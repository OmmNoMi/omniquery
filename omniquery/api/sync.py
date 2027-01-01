import base64
import hashlib
import io
import json
import os
import re
from logging import LogRecord
from logging.handlers import RotatingFileHandler
from pathlib import Path

import frappe
from frappe import N_, _
from frappe.utils import (
	add_days,
	cint,
	flt,
	get_datetime,
	now_datetime,
)
from frappe.utils.data import convert_utc_to_system_timezone
from frappe.utils.synchronization import filelock
from PIL import Image

from omniquery.omniquery.doctype.omniquery_surveyor.omniquery_surveyor import ensure_surveyor_for_user
from omniquery.permissions import template_workspace
from omniquery.services.answer_files import answer_file_name
from omniquery.services.idempotency import canonical_key, invalid_key_message, new_key
from omniquery.services.location import apply_location, located
from omniquery.site_settings import quality_limits, site_settings

from .limits import DRAFTS, SUBMISSIONS, UPLOADS, hourly_limit
from .survey import resolve_template_name, user_can_fill_in


def parse_local_datetime(val):
	"""Return `val` as a system-timezone "YYYY-MM-DD HH:MM:SS" string.

	The field app sends `new Date().toISOString()` (UTC, ending in "Z"), so values
	with an offset are converted to the site's timezone. A missing value means
	"captured now". A value that cannot be read returns None: the caller still
	saves the answers, leaves captured_at_local empty and logs the raw value,
	instead of inventing a time or rejecting the whole response.
	"""
	if isinstance(val, str):
		val = val.strip()
	if not val:
		return now_datetime().strftime("%Y-%m-%d %H:%M:%S")
	try:
		dt = get_datetime(val)
	except (ValueError, OverflowError, TypeError):
		dt = None
	if dt and dt.tzinfo:
		dt = convert_utc_to_system_timezone(dt)
	return dt.strftime("%Y-%m-%d %H:%M:%S") if dt else None


def log_invalid_captured_at(idempotency_key, raw_value):
	"""Record an unreadable captured_at_local against the response it belongs to.

	Safe inside the batch_push savepoint: Frappe stores Error Log as MyISAM, so a
	rollback of the response never removes this entry.
	"""
	frappe.log_error(
		title="OmniQuery: invalid captured_at_local",
		message=f"Saved the answers with captured_at_local empty. Received: {raw_value!r}",
		reference_doctype="OmniQuery Response",
		reference_name=idempotency_key,
	)


# The newest payloads are kept, up to this many files of this size
PAYLOAD_LOG_MAX_BYTES = 50 * 1024 * 1024
PAYLOAD_LOG_BACKUPS = 9
PAYLOAD_LOG = "omniquery_payloads_dump.jsonl"
PAYLOAD_LOG_LOCK = "omniquery_payloads"


class PayloadLog(RotatingFileHandler):
	"""A size-limited log that only the account running the site can read: it holds interviews."""

	def _open(self):
		stream = super()._open()
		os.chmod(self.baseFilename, 0o600)
		return stream


def log_raw_ingestion_dump(endpoint, raw_payload, client_ip=None, surveyor=None):
	"""
	Appends the payload as received to a JSONL file on the server, apart from the database, so an
	interview can be recovered when its write fails. The oldest file goes once the log is full, and
	OmniQuery Settings can turn the copies off or delete them by age (delete_old_payloads).
	"""
	try:
		if not site_settings().auto_backup_on_submission:
			return
		log_dir = frappe.get_site_path("logs")
		os.makedirs(log_dir, exist_ok=True)
		payload_str = raw_payload if isinstance(raw_payload, str) else frappe.as_json(raw_payload)
		record = {
			"timestamp": str(now_datetime()),
			"endpoint": endpoint,
			"client_ip": client_ip or getattr(frappe.local, "request_ip", "127.0.0.1"),
			"surveyor": surveyor or frappe.session.user,
			"payload": payload_str,
		}
		log = PayloadLog(
			os.path.join(log_dir, PAYLOAD_LOG),
			maxBytes=PAYLOAD_LOG_MAX_BYTES,
			backupCount=PAYLOAD_LOG_BACKUPS,
			encoding="utf-8",
		)
		try:
			with filelock(PAYLOAD_LOG_LOCK, timeout=10):
				log.emit(LogRecord("omniquery", 20, "", 0, json.dumps(record, ensure_ascii=False), None, None))
		finally:
			log.close()
	except Exception:
		pass


def delete_old_payloads():
	"""Daily: drops the safety copies older than OmniQuery Settings keeps them. 0 days keeps them all."""
	days = site_settings().dr_retention_days
	if not days:
		return
	oldest_kept = str(add_days(now_datetime(), -days))
	with filelock(PAYLOAD_LOG_LOCK):
		for path in Path(frappe.get_site_path("logs")).glob(f"{PAYLOAD_LOG}*"):
			if path.suffix != ".tmp":
				drop_lines_before(path, oldest_kept)


def drop_lines_before(path, oldest_kept):
	"""Rewrites a payload file without the lines received before `oldest_kept`. A line that cannot be
	read has no date to judge it by, so it goes with the one before it."""
	kept, old, dropped = path.with_name(f"{path.name}.tmp"), False, False
	with open(path, encoding="utf-8") as lines, open(kept, "w", encoding="utf-8", opener=owner_only) as out:
		for line in lines:
			try:
				old = json.loads(line)["timestamp"] < oldest_kept
			except (ValueError, KeyError, TypeError):
				pass
			if old:
				dropped = True
				continue
			if not dropped:
				break  # the oldest lines come first, so this file has nothing to drop
			out.write(line)
	if not dropped:
		kept.unlink()
	elif kept.stat().st_size:
		os.replace(kept, path)
	else:
		kept.unlink()
		path.unlink()


def owner_only(path, flags):
	return os.open(path, flags, 0o600)


def resolve_surveyor(user=None):
	"""The Surveyor linked to `user`, by default the session user (#35).

	Callers pass nothing: who did a survey comes from the session, never from a name in the
	payload, so a client can neither pick another person's Surveyor nor mint new ones. When there is
	none to be had this raises: work is never credited to someone else.
	"""
	user = user or frappe.session.user
	return ensure_surveyor_for_user(user)


def resolve_respondent(val, survey_template):
	"""The registered respondent a device named by id, UID or name, looked up in the survey's own workspace only."""
	val = str(val or "").strip()
	if not val:
		return None
	workspace = template_workspace(survey_template) or ["is", "not set"]
	for field in ("name", "respondent_uid", "primary_name"):
		if name := frappe.db.get_value("OmniQuery Respondent", {field: val, "workspace": workspace}, "name"):
			return name
	return None


def sanitize_value_text(val_raw):
	if val_raw is None or isinstance(val_raw, (dict, list)):
		return None
	import re
	cleaned = re.sub(r"<script.*?>.*?</script>", "", str(val_raw), flags=re.IGNORECASE | re.DOTALL)
	cleaned = re.sub(r"<style.*?>.*?</style>", "", cleaned, flags=re.IGNORECASE | re.DOTALL)
	return frappe.utils.strip_html(cleaned)


def response_items(sub):
	"""The answers in a payload as Response Item rows. Text is stripped of HTML, because reports and print
	views show it. A device never names an attachment: upload_answer_file
	sets it once the picture is stored, and the payload is kept."""
	return [response_item(item) for item in sub.get("items", [])]


def response_item(item):
	value = item.get("value")
	return {
		"question_code": sanitize_value_text(item.get("question_code")),
		"question_label": sanitize_value_text(item.get("question_label")),
		"value_text": sanitize_value_text(value),
		"value_numeric": flt(value) if isinstance(value, (int, float)) else None,
		"value_json": frappe.as_json(value) if isinstance(value, (dict, list)) else None,
	}


def set_field_value(doc, q, val):
	if not doc.meta.has_field(q) or val is None:
		return
	df = doc.meta.get_field(q)
	if df.fieldtype == "Table" and isinstance(val, list):
		for row in val:
			if isinstance(row, dict):
				doc.append(q, row)
	elif df.fieldtype == "Check":
		doc.set(q, 1 if val else 0)
	elif df.fieldtype in ["Int", "Float", "Currency"]:
		try:
			doc.set(q, float(val) if df.fieldtype != "Int" else int(val))
		except Exception:
			pass
	else:
		doc.set(q, ", ".join(str(v) for v in val) if isinstance(val, list) else str(val))


def calculate_haversine_distance(lat1, lon1, lat2, lon2):
	"""Calculates distance between two GPS coordinates in meters using Haversine formula."""
	import math
	try:
		lat1, lon1, lat2, lon2 = map(float, [lat1, lon1, lat2, lon2])
		R = 6371000  # Radius of Earth in meters
		phi1, phi2 = math.radians(lat1), math.radians(lat2)
		delta_phi = math.radians(lat2 - lat1)
		delta_lambda = math.radians(lon2 - lon1)

		a = (
			math.sin(delta_phi / 2.0) ** 2
			+ math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
		)
		c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
		return round(R * c, 1)
	except Exception:
		return None


def process_automated_audit(resp_doc, raw_sub):
	"""Records the speedrun and GPS-variance quality signals on the Response. It never creates a
	Supervisor Audit: an audit is a human sign-off, made only by a supervisor reviewing the response."""
	try:
		if not resp_doc or not resp_doc.name:
			return
		signals = quality_signals(resp_doc, raw_sub)
		frappe.db.set_value("OmniQuery Response", resp_doc.name, signals)
		resp_doc.update(signals)
	except Exception:
		frappe.log_error("Process automated audit error", frappe.get_traceback())


def quality_signals(resp_doc, raw_sub):
	"""Frappe number columns cannot be empty, so an unmeasured time or distance is stored as 0;
	neither can really be 0 (time needs at least 5 seconds), and the form hides them when 0."""
	settings = quality_limits(template_workspace(resp_doc.survey_template))
	time_spent, gps_variance = telemetry_time_spent(resp_doc, raw_sub), telemetry_gps_variance(resp_doc)
	checks = (speedrun_reason(len(resp_doc.items or []), time_spent, settings), gps_reason(gps_variance, settings))
	reasons = [reason for reason in checks if reason]
	signals = {"time_spent_seconds": cint(time_spent), "gps_distance_variance_meters": flt(gps_variance),
		"is_outlier_flagged": 1 if reasons else 0, "outlier_reasons": "; ".join(reasons) or None}
	if reasons and resp_doc.survey_status != "Approved":
		signals["survey_status"] = "Audit Flagged"
	return signals


def telemetry_time_spent(resp_doc, raw_sub):
	"""The client's own timing, else the gap between capture and sync when it looks like one sitting."""
	if raw_sub.get("time_spent_seconds"):
		return cint(raw_sub["time_spent_seconds"])
	if not resp_doc.captured_at_local:
		return None
	gap = abs((get_datetime(resp_doc.synced_at or now_datetime()) - get_datetime(resp_doc.captured_at_local)).total_seconds())
	return int(gap) if 5 <= gap <= 14400 else None


def telemetry_gps_variance(resp_doc):
	"""Metres between where the response was captured and where its respondent is recorded."""
	if not (located(resp_doc) and resp_doc.respondent):
		return None
	home = frappe.db.get_value(
		"OmniQuery Respondent", resp_doc.respondent, ["gps_status", "gps_latitude", "gps_longitude"], as_dict=True
	)
	if not located(home):
		return None
	return calculate_haversine_distance(resp_doc.gps_latitude, resp_doc.gps_longitude, home.gps_latitude, home.gps_longitude)


def speedrun_reason(items_count, time_spent, settings):
	if not settings.check_speed:
		return None
	min_expected = items_count * settings.speed_threshold_sec_per_question
	if items_count < settings.min_questions_for_speed_check or time_spent is None or time_spent >= min_expected:
		return None
	return f"Speedrun detected: {time_spent}s for {items_count} questions (min threshold: {min_expected}s)"


def gps_reason(gps_variance, settings):
	limit = settings.gps_distance_threshold_m
	if not settings.check_distance or gps_variance is None or gps_variance <= limit:
		return None
	return f"GPS variance high: {gps_variance}m from respondent centroid (>{limit}m)"


def refuse_ended_session():
	"""Raise SessionExpired (401) for a request whose session has ended, as Frappe does on a method that
	needs a sign-in (frappe.is_whitelisted). Such a request runs as Guest: on a public template its
	interview would be filed under the Guest Surveyor and owned by Guest, so the surveyor's own retry is
	refused as an overwrite; on any other it would be REJECTED, which the device quarantines (#127).

	Frappe marks the flag only for the first request after the session ends, whose response resets the
	cookie to Guest; the device checks that cookie itself before each sync (syncCall in useWAL.js). The
	Guest test is Frappe's own, kept so the two read alike."""
	if frappe.session.user == "Guest" and frappe.response.get("session_expired"):
		raise frappe.SessionExpired


def refuse_guest():
	"""Refuse a Guest with Frappe's own PermissionError (403) and message for a method that needs a
	sign-in (frappe.is_whitelisted), so a surveyor's device keeps its queue and asks for a sign-in (#127)."""
	if frappe.session.user == "Guest":
		frappe.throw(_("You are not permitted to access this resource. Login to access"), frappe.PermissionError)


@frappe.whitelist(allow_guest=True)
@hourly_limit(DRAFTS)
def sync_draft(data=None):
	"""
	Lightweight in-flight live draft save handler.
	Upserts OmniQuery Response in 'Draft' status, named by the device's idempotency key.
	"""
	refuse_ended_session()
	raw_data = None
	if data is None:
		if hasattr(frappe.local, "request") and frappe.local.request:
			try:
				raw_data = frappe.request.get_data(as_text=True)
			except Exception:
				pass
		if not raw_data and hasattr(frappe.local, "form_dict") and frappe.local.form_dict:
			raw_data = frappe.local.form_dict.get("data")
		data = frappe.parse_json(raw_data) if isinstance(raw_data, str) else (raw_data or {})

	log_raw_ingestion_dump("sync_draft", raw_data or data, client_ip=getattr(frappe.local, "request_ip", "127.0.0.1"), surveyor=frappe.session.user)

	sub = data.get("draft") if isinstance(data, dict) and "draft" in data else data
	if not isinstance(sub, dict):
		return {"status": "REJECTED", "error": "Invalid draft payload"}

	template_name = resolve_template_name(sub.get("survey_template"))
	idempotency_key = canonical_key(sub["idempotency_key"]) if sub.get("idempotency_key") else new_key()
	if not idempotency_key:
		return {"status": "REJECTED", "error": invalid_key_message()}

	current_user = frappe.session.user

	# Security: Strict template RBAC validation
	if not user_can_fill_in(template_name, user=current_user):
		refuse_guest()
		return {"status": "REJECTED", "error": NO_ACCESS}

	doc_name = (
		frappe.db.get_value("OmniQuery Response", {"idempotency_key": idempotency_key}, "name")
		or (idempotency_key if frappe.db.exists("OmniQuery Response", idempotency_key) else None)
	)

	if doc_name:
		if started_by_another(doc_name, current_user):
			log_refusal(idempotency_key, STARTED_BY_ANOTHER, sub, template_name)
			return {"status": "REJECTED", "error": STARTED_BY_ANOTHER}

		resp_doc = frappe.get_doc("OmniQuery Response", doc_name)
		if resp_doc.survey_status != "Draft":
			return {"status": "ALREADY_SUBMITTED", "doc_name": resp_doc.name}
		if not frappe.db.exists("OmniQuery Surveyor", resp_doc.surveyor):
			# deleted since: Frappe refuses to save a dead link, and the device would try again for ever (#163)
			resp_doc.surveyor = resolve_surveyor(resp_doc.owner)
	elif not sub.get("items"):
		# answered and cleared before it was ever sent: there is nothing here to clear (#128)
		return {"status": "SUCCESS", "doc_name": None, "survey_status": "Draft"}
	else:
		resp_doc = frappe.new_doc("OmniQuery Response")
		resp_doc.idempotency_key = idempotency_key
		resp_doc.survey_template = template_name
		resp_doc.survey_status = "Draft"
		resp_doc.surveyor = resolve_surveyor()

	resp_doc.template_version = sub.get("template_version") or 1
	resp_doc.respondent = resolve_respondent(sub.get("respondent"), template_name)
	apply_location(resp_doc, sub)
	resp_doc.captured_at_local = parse_local_datetime(sub.get("captured_at_local"))
	resp_doc.synced_at = now_datetime()
	resp_doc.response_payload = frappe.as_json(sub)

	resp_doc.set("items", response_items(sub))

	if doc_name:
		resp_doc.save(ignore_permissions=True)
	else:
		resp_doc.insert(ignore_permissions=True)
	frappe.db.commit()

	return {"status": "SUCCESS", "doc_name": resp_doc.name, "survey_status": "Draft"}


def normalize_submission_payload(sub):
	"""Map a legacy offline WAL entry {template_name, responses, saved_at, gps_coordinates} onto the
	canonical batch_push fields. A canonical field the client already sent always wins. A non-dict gives {}."""
	if not isinstance(sub, dict):
		return {}
	gps = sub["gps_coordinates"] if isinstance(sub.get("gps_coordinates"), dict) else {}
	legacy = {
		"survey_template": sub.get("template_name"),
		"items": legacy_items(sub.get("responses")),
		"captured_at_local": sub.get("saved_at"),
		"gps_latitude": first_present(gps, "latitude", "lat"),
		"gps_longitude": first_present(gps, "longitude", "lng", "lon"),
		"gps_accuracy": gps.get("accuracy"),
	}
	return {**sub, **{k: v for k, v in legacy.items() if v is not None and sub.get(k) in (None, "", [])}}


def legacy_items(responses):
	"""Legacy WAL entries stored answers as {question_code: value}; a list is already item-shaped."""
	if isinstance(responses, dict):
		return [{"question_code": str(k), "value": v} for k, v in responses.items()]
	return responses if isinstance(responses, list) else None


def first_present(values, *keys):
	"""The first of keys that is set, so a 0 coordinate is kept rather than skipped as falsy."""
	return next((values[k] for k in keys if values.get(k) is not None), None)


def resolve_idempotency_key(sub, template_name, payload_hash):
	"""The client's key in canonical form, or None when it is not a UUIDv4 (see services/idempotency).
	Without one, a valid submission gets a new key, and an invalid one gets a key derived from its
	payload, so its retries share one audit log and error row."""
	if sub.get("idempotency_key"):
		return canonical_key(sub["idempotency_key"])
	if template_name:
		return new_key()
	return f"OQS-INVALID-{payload_hash[:12]}"


def upsert_audit_log(idempotency_key, fields):
	"""Create or update the Sync Audit Log for a key and commit it. Returns its name; a failed
	write is logged, never raised, so one bad audit write does not stop the rest of the batch."""
	try:
		name = frappe.db.get_value("OmniQuery Sync Audit Log", {"idempotency_key": idempotency_key}, "name")
		audit = frappe.get_doc("OmniQuery Sync Audit Log", name) if name else frappe.new_doc("OmniQuery Sync Audit Log")
		audit.update({"idempotency_key": idempotency_key, "processed_at": now_datetime(), **fields})
		(audit.save if name else audit.insert)(ignore_permissions=True)
		frappe.db.commit()
		return audit.name
	except Exception:
		frappe.log_error(f"Sync Audit Log write failed for {idempotency_key}", frappe.get_traceback())


def log_field_error(idempotency_key, error_message, raw_payload_str, fields):
	"""Insert one Field Error Log per (idempotency key, error), so client retries do not add duplicates."""
	row = {"question_code": idempotency_key, "error_message": str(error_message)[:1000]}
	try:
		if frappe.db.exists("OmniQuery Field Error Log", row):
			return
		frappe.get_doc({"doctype": "OmniQuery Field Error Log", **row, **fields, "logged_at": now_datetime(),
			"device_info": raw_payload_str[:4000]}).insert(ignore_permissions=True)
		frappe.db.commit()
	except Exception:
		frappe.log_error(f"Field Error Log write failed for {idempotency_key}", frappe.get_traceback())


# the app shows these to the surveyor and translates them, so they go there in English
NO_ACCESS = N_("You do not have access to this survey now, so the server cannot accept this interview from you. Your answers are kept on this device. Ask your manager for help.")
STARTED_BY_ANOTHER = N_("This interview was started under another sign-in, so the server cannot accept it from yours. Your answers are kept on this device. Ask your manager for help.")


def started_by_another(response, user):
	"""Whether `response` belongs to someone else, so `user` may not write to it. Administrators may."""
	owner = frappe.db.get_value("OmniQuery Response", response, "owner")
	return bool(owner) and owner != user and user != "Administrator" and "System Manager" not in frappe.get_roles(user)


def log_refusal(idempotency_key, reason, sub, template_name):
	"""Tell managers about an interview refused to its sender. It goes in the Field Error Log, which only
	adds rows: the Sync Audit Log has one row per key, and that one belongs to the response's owner."""
	log_field_error(idempotency_key, reason, frappe.as_json(sub), {
		"survey_template": template_name, "template_version": sub.get("template_version") or 1,
		"surveyor": frappe.session.user,
	})


@frappe.whitelist(allow_guest=True)
@hourly_limit(SUBMISSIONS)
def batch_push(submissions=None):
	"""
	Lightweight Zero-Loss Sync Handler.
	Files each submission as a Response named by its idempotency key.
	"""
	raw_data = None
	if submissions is None:
		if hasattr(frappe.local, "request") and frappe.local.request:
			try:
				raw_data = frappe.request.get_data(as_text=True)
			except Exception:
				pass
		if not raw_data and hasattr(frappe.local, "form_dict") and frappe.local.form_dict:
			raw_data = frappe.local.form_dict.get("data")

		payload = frappe.parse_json(raw_data) if isinstance(raw_data, str) else (raw_data or {})
		submissions = payload.get("submissions", [])
		if isinstance(payload, list):
			submissions = payload
		elif not submissions and "idempotency_key" in payload:
			submissions = [payload]
	return push_submissions(submissions, raw_data=raw_data)


def is_refusal(error):
	"""Whether the submission was refused, by Frappe's own mark for it: a 4xx http_status_code, as on
	ValidationError. Anything else is a fault of the server, and says nothing about the answers."""
	return 400 <= getattr(error, "http_status_code", 500) < 500


def push_submissions(submissions, surveyor=None, raw_data=None):
	"""File each submission as a Response, credited to `surveyor`.

	Only server code passes `surveyor`: a replayed audit log credits the Surveyor it recorded at the
	first attempt. batch_push, the client endpoint, never does, so a client's work is always credited
	to the session user's Surveyor (#35)."""
	client_ip = getattr(frappe.local, "request_ip", "127.0.0.1")
	current_user = frappe.session.user
	refuse_ended_session()

	# Security: Guests are strictly limited to single-form submission (no batch processing)
	if len(submissions) > 1:
		refuse_guest()

	# Durable file-system dump: guaranteed never to fail even under DB lockouts
	log_raw_ingestion_dump("batch_push", raw_data or submissions, client_ip=client_ip, surveyor=current_user)

	try:
		surveyor = surveyor or resolve_surveyor()
	except Exception:
		# nothing is wrong with the interviews, so each waits on the device until there is a Surveyor to credit
		frappe.log_error(f"Could not resolve a Surveyor for {current_user}", frappe.get_traceback())
		return {"results": [{"idempotency_key": normalize_submission_payload(sub).get("idempotency_key"), "status": "SERVER_ERROR"} for sub in submissions]}
	results = []

	for raw_sub in submissions:
		sub = normalize_submission_payload(raw_sub)
		raw_payload_str = frappe.as_json(raw_sub)
		payload_hash = hashlib.sha256(raw_payload_str.encode("utf-8")).hexdigest()
		template_name = resolve_template_name(sub["survey_template"]) if sub.get("survey_template") else None
		idempotency_key = resolve_idempotency_key(sub, template_name, payload_hash)
		# the device matches each result to its queue entry by the key it sent, spelled as it sent it
		reply_key = sub.get("idempotency_key") or idempotency_key

		# Terminal: a key that is not a UUIDv4 would file the interview under a name another device can pick
		if not idempotency_key:
			idempotency_key = str(reply_key)[:140]
			err_msg = invalid_key_message()
			upsert_audit_log(idempotency_key, {
				"surveyor": surveyor, "sync_status": "REJECTED", "client_ip": client_ip,
				"payload_hash_sha256": payload_hash, "raw_payload": raw_payload_str, "error_message": err_msg,
			})
			log_field_error(idempotency_key, err_msg, raw_payload_str, {"surveyor": str(current_user)})
			results.append({"idempotency_key": reply_key, "status": "REJECTED", "error": err_msg})
			continue

		# Terminal: a payload with no template cannot become a Response, however often it is retried
		if not template_name:
			err_msg = "Unknown payload shape: missing survey_template"
			upsert_audit_log(idempotency_key, {
				"surveyor": surveyor, "sync_status": "FAILED", "client_ip": client_ip,
				"payload_hash_sha256": payload_hash, "raw_payload": raw_payload_str, "error_message": err_msg,
			})
			log_field_error(idempotency_key, err_msg, raw_payload_str, {"surveyor": str(current_user)})
			results.append({"idempotency_key": reply_key, "status": "INVALID_SHAPE", "error": err_msg})
			continue

		# Security: Strict template RBAC validation
		if not user_can_fill_in(template_name, user=current_user):
			err_msg = f"Permission denied for template {template_name}"
			upsert_audit_log(idempotency_key, {
				"surveyor": surveyor, "sync_status": "REJECTED",
				"client_ip": client_ip, "raw_payload": raw_payload_str, "error_message": err_msg,
			})
			# the audit log above is committed, so a manager still finds the refused Guest's interview
			refuse_guest()
			results.append({"idempotency_key": reply_key, "status": "REJECTED", "error": NO_ACCESS})
			continue

		# Check existing document
		doc_name = (
			frappe.db.get_value("OmniQuery Response", {"idempotency_key": idempotency_key}, "name")
			or (idempotency_key if frappe.db.exists("OmniQuery Response", idempotency_key) else None)
		)

		if doc_name:
			if started_by_another(doc_name, current_user):
				err_msg = STARTED_BY_ANOTHER
				log_refusal(idempotency_key, err_msg, sub, template_name)
				results.append({"idempotency_key": reply_key, "status": "REJECTED", "error": err_msg})
				continue

			# a submitted response is final, Rejected included: a retried payload must not undo a review
			if frappe.db.get_value("OmniQuery Response", doc_name, "docstatus") == 1:
				results.append({
					"idempotency_key": reply_key,
					"status": "DUPLICATE_SKIPPED",
					"doc_name": doc_name,
				})
				continue

		# Phase 1: Pre-save in OmniQuery Sync Audit Log with PENDING status and full raw JSON dump
		audit_doc_name = upsert_audit_log(idempotency_key, {
			"surveyor": surveyor, "sync_status": "PENDING",
			"client_ip": client_ip, "payload_hash_sha256": payload_hash, "raw_payload": raw_payload_str,
			"error_message": None,
		})

		# Phase 2: Savepoint-protected Response Document Creation
		savepoint = f"sp_sync_{idempotency_key.replace('-', '_')}"
		try:
			frappe.db.savepoint(savepoint)

			if doc_name:
				resp_doc = frappe.get_doc("OmniQuery Response", doc_name)
			else:
				resp_doc = frappe.new_doc("OmniQuery Response")
				resp_doc.idempotency_key = idempotency_key
				resp_doc.survey_template = template_name

			resp_doc.template_version = sub.get("template_version") or 1
			resp_doc.survey_status = "Submitted"
			resp_doc.surveyor = surveyor
			resp_doc.respondent = resolve_respondent(sub.get("respondent"), template_name)
			apply_location(resp_doc, sub)
			resp_doc.captured_at_local = parse_local_datetime(sub.get("captured_at_local"))
			if resp_doc.captured_at_local is None:
				log_invalid_captured_at(idempotency_key, sub.get("captured_at_local"))
			resp_doc.synced_at = now_datetime()
			resp_doc.response_payload = raw_payload_str
			resp_doc.docstatus = 1  # insert or save as a submit, in one write

			resp_doc.set("items", response_items(sub))

			if doc_name:
				resp_doc.save(ignore_permissions=True)
			else:
				resp_doc.insert(ignore_permissions=True)

			# Phase 3: Telemetry Analysis & Supervisor Audit Synthesis
			process_automated_audit(resp_doc, sub)

			# Phase 2b: Update Audit to SUCCESS
			if audit_doc_name:
				frappe.db.set_value(
					"OmniQuery Sync Audit Log",
					audit_doc_name,
					{
						"survey_response": resp_doc.name,
						"sync_status": "SUCCESS",
						"processed_at": now_datetime(),
						"error_message": None,
					},
				)
				frappe.db.commit()

			results.append({
				"idempotency_key": reply_key,
				"status": "SUCCESS",
				"doc_name": resp_doc.name,
				"synced_at": str(resp_doc.synced_at),
			})
		except Exception as e:
			frappe.db.rollback(save_point=savepoint)
			frappe.log_error(f"OmniQuery Sync Error for {idempotency_key}", frappe.get_traceback())

			# Phase 2c: Update Audit to FAILED
			if audit_doc_name:
				try:
					frappe.db.set_value(
						"OmniQuery Sync Audit Log",
						audit_doc_name,
						{
							"sync_status": "FAILED",
							"error_message": str(e)[:1000],
							"processed_at": now_datetime(),
						},
					)
					frappe.db.commit()
				except Exception:
					pass

			# Record Field Error Log so administrators can inspect failed submissions in Desk (Dedup on idempotency_key + error)
			log_field_error(idempotency_key, e, raw_payload_str, {
				"survey_template": template_name, "template_version": sub.get("template_version") or 1,
				"surveyor": current_user, "stack_trace": frappe.get_traceback(),
			})

			# a server fault's text is for the logs above, never for the device: the device keeps the interview and tries again
			outcome = {"status": "FAILED", "error": str(e)} if is_refusal(e) else {"status": "SERVER_ERROR"}
			results.append({"idempotency_key": reply_key, **outcome})

	frappe.db.commit()
	return {"results": results}


AUDIO_EXTENSIONS = {".webm", ".mp4", ".ogg", ".opus", ".wav", ".aac", ".m4a"}
MAX_AUDIO_SIZE = 50 * 1024 * 1024


def uploaded_audio():
	"""The file of a multipart upload, or None when the audio came as base64."""
	files = getattr(getattr(frappe.local, "request", None), "files", None) or {}
	return files.get("file") or files.get("audio")


def read_audio(uploaded_file):
	"""The recording's bytes, reading no more of an upload than shows that it is too large."""
	content = uploaded_file.read(MAX_AUDIO_SIZE + 1) if uploaded_file else None
	encoded = frappe.local.form_dict.get("file_base64") or frappe.local.form_dict.get("data")
	if content or not encoded:
		return content
	try:
		return base64.b64decode(encoded.split(",", 1)[-1])
	except ValueError as error:
		frappe.throw(_("Invalid base64 audio content: {0}").format(str(error)))


def response_to_attach_to(name):
	"""The interview a device adds a file to, by its name or its idempotency key, when this user may."""
	if not frappe.db.exists("OmniQuery Response", name):
		name = frappe.db.get_value("OmniQuery Response", {"idempotency_key": name}, "name") or name
	response = frappe.get_doc("OmniQuery Response", name)
	user = frappe.session.user

	if user == "Guest":
		survey = frappe.db.get_value(
			"OmniQuery Template",
			response.survey_template,
			["is_public_citizen_link", "is_public"],
			as_dict=True,
		)
		allowed = survey and (survey.is_public_citizen_link or survey.is_public) and response.owner == "Guest"
	else:
		allowed = (
			user == "Administrator"
			or "System Manager" in frappe.get_roles(user)
			or user in (response.owner, response.surveyor)
			or (response.surveyor and frappe.db.get_value("OmniQuery Surveyor", response.surveyor, "user") == user)
		)
	if not allowed:
		frappe.throw(_("You do not have permission to add files to this response"), frappe.PermissionError)
	return response


@frappe.whitelist(allow_guest=True)
@hourly_limit(UPLOADS)
def upload_response_audio(response_name=None, idempotency_key=None, filename=None):
	"""
	Uploads an interview audio recording file and binds it to OmniQuery Response.
	Accepts multipart file upload (frappe.request.files['file']) or base64 audio content.
	"""
	from frappe.utils.file_manager import save_file

	target_name = response_name or idempotency_key
	if not target_name and hasattr(frappe.local, "form_dict"):
		target_name = frappe.local.form_dict.get("response_name") or frappe.local.form_dict.get("idempotency_key")

	if not target_name:
		frappe.throw(_("Missing response_name or idempotency_key"), frappe.ValidationError)

	target_name = response_to_attach_to(target_name).name

	uploaded_file = uploaded_audio()
	file_name = (
		filename
		or frappe.local.form_dict.get("filename")
		or getattr(uploaded_file, "filename", None)
		or f"interview_{target_name}.webm"
	)

	# Security Gate 2: Audio extension whitelist, on the name the file is saved under
	if os.path.splitext(file_name)[1].lower() not in AUDIO_EXTENSIONS:
		frappe.throw(
			_("Invalid file format. Only audio recordings (.webm, .mp4, .ogg, .opus, .wav, .aac, .m4a) are allowed."),
			frappe.ValidationError,
		)

	# Security Gate 3: File size constraint (50MB maximum)
	file_content = read_audio(uploaded_file)
	if not file_content:
		frappe.throw(_("No audio file content received"), frappe.ValidationError)
	if len(file_content) > MAX_AUDIO_SIZE:
		frappe.throw(_("Audio recording exceeds the 50MB size limit"), frappe.ValidationError)

	# Save file and link as attachment to OmniQuery Response
	file_doc = save_file(
		fname=file_name,
		content=file_content,
		dt="OmniQuery Response",
		dn=target_name,
		folder="Home",
		decode=False,
		is_private=1,
		df="audio_recording",
	)

	# Update audio_recording field on the Response
	frappe.db.set_value("OmniQuery Response", target_name, "audio_recording", file_doc.file_url)
	frappe.db.commit()

	return {
		"status": "SUCCESS",
		"doc_name": target_name,
		"file_name": file_doc.file_name,
		"file_url": file_doc.file_url,
	}


# the names the app gives its pictures: one of its own ids, and the kind of picture
ANSWER_FILE_NAME = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(webp|jpg|png)")
PICTURE_FORMATS = {"webp": "WEBP", "jpg": "JPEG", "png": "PNG"}
MAX_PICTURE_SIZE = 10 * 1024 * 1024


def read_picture(file_base64, picture_format):
	"""The picture's bytes, once they are shown to be a picture of that format."""
	encoded = str(file_base64 or "").split(",", 1)[-1]
	if len(encoded) > MAX_PICTURE_SIZE * 4 / 3 + 4:
		frappe.throw(_("The picture is larger than 10 MB"), frappe.ValidationError)
	try:
		content = base64.b64decode(encoded, validate=True)
		with Image.open(io.BytesIO(content), formats=[picture_format]) as picture:
			picture.verify()
	except Exception:
		frappe.throw(_("The file is not a picture that can be read"), frappe.ValidationError)
	return content


@frappe.whitelist(allow_guest=True)
@hourly_limit(UPLOADS)
def upload_answer_file(response_name: str, file_name: str, file_base64: str | None = None):
	"""Puts a photo or signature on the answer that names it, {"file": file_name}. Only a submitted
	interview takes one, and only a file its own answers name; sending it again changes nothing."""
	from frappe.utils.file_manager import save_file

	if not ANSWER_FILE_NAME.fullmatch(file_name):
		frappe.throw(_("Invalid file name"), frappe.ValidationError)
	response = response_to_attach_to(response_name)
	if response.docstatus != 1:
		frappe.throw(_("Photos and signatures are added once the interview is submitted"), frappe.ValidationError)
	item = next((item for item in response.items if answer_file_name(item.value_json) == file_name), None)
	if not item:
		frappe.throw(_("No answer of this interview names this file"), frappe.ValidationError)

	file_url = item.attachment_file
	if not file_url:
		file_url = save_file(
			fname=file_name,
			content=read_picture(file_base64, PICTURE_FORMATS[file_name.rsplit(".", 1)[-1]]),
			dt="OmniQuery Response",
			dn=response.name,
			folder="Home",
			decode=False,
			is_private=1,
		).file_url
		frappe.db.set_value("OmniQuery Response Item", item.name, "attachment_file", file_url)
		frappe.db.commit()
	return {"status": "SUCCESS", "doc_name": response.name, "file_url": file_url}
