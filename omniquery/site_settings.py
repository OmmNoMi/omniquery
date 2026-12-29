"""OmniQuery Settings, read in one place. The doctype holds each default, so none is repeated in code."""

import frappe
from frappe import _
from frappe.utils import cast, cint

SETTINGS = "OmniQuery Settings"

TEXT_SIZES = {"Normal": "md", "Large": "lg", "Extra Large": "xl"}
THEMES = {"Light": "light", "Dark": "dark", "Same as the Device": "auto"}
SOUND_QUALITIES = {"Small Files": 24000, "Standard": 48000, "High": 96000}
# a longer one would not fit in a browser timer, and no interview lasts a day
RECORDING_MINUTES = (0, 24 * 60)
AUDIO_FORMATS = {"Opus (WebM)": "webm", "AAC (MP4)": "mp4"}


def site_settings():
	"""Every setting, with its default for one that was never saved, so a saved 0 is honoured.
	A setting the site has not migrated yet reads as None."""
	saved = frappe.db.get_singles_dict(SETTINGS)
	values = frappe._dict()
	for df in frappe.get_meta(SETTINGS).get("fields"):
		value = saved.get(df.fieldname)
		values[df.fieldname] = cast(df.fieldtype, df.default if value is None else value)
	return values


# what a workspace may set for itself, under the same names in both doctypes
QUALITY_LIMITS = (
	"check_speed",
	"speed_threshold_sec_per_question",
	"min_questions_for_speed_check",
	"check_distance",
	"gps_distance_threshold_m",
)


def quality_limits(workspace=None):
	"""The workspace's own limits when it has chosen to set them, else the platform's."""
	own = workspace and frappe.db.get_value(
		"OmniQuery Workspace", workspace, ["own_quality_checks", *QUALITY_LIMITS], as_dict=True
	)
	limits = own if own and own.own_quality_checks else site_settings()
	return frappe._dict({field: limits[field] for field in QUALITY_LIMITS})


def validate_ranges(doc, ranges):
	for fieldname, (least, most) in ranges.items():
		if not least <= cint(doc.get(fieldname)) <= most:
			label = _(doc.meta.get_label(fieldname))
			frappe.throw(_("{0} must be from {1} to {2}.").format(frappe.bold(label), least, most))


def field_app_settings():
	"""What the field app needs, in the app's own words. One with no value is left out, and the app
	then uses its own."""
	saved = site_settings()
	settings = {
		"app_language": saved.default_app_language,
		"text_size": TEXT_SIZES.get(saved.default_text_size),
		"theme": THEMES.get(saved.default_theme),
		"gps_wait_seconds": saved.gps_wait_seconds,
		"gps_reuse_seconds": saved.gps_reuse_seconds,
		"allow_recording": saved.enable_continuous_audio,
		"recording_minutes": saved.max_audio_duration_mins,
		"recording_bits_per_second": SOUND_QUALITIES.get(saved.audio_quality),
		"recording_format": AUDIO_FORMATS.get(saved.audio_format),
	}
	return {key: value for key, value in settings.items() if value not in (None, "")}


def save_missing_settings():
	"""Saves the default of each setting the site has no value for. The form shows a missing one as
	empty or off, and saving the form would then make that its value."""
	saved = frappe.db.get_singles_dict(SETTINGS)
	missing = {
		df.fieldname: df.default
		for df in frappe.get_meta(SETTINGS).get("fields")
		if df.default is not None and saved.get(df.fieldname) is None
	}
	if missing:
		frappe.db.set_single_value(SETTINGS, missing, update_modified=False)
