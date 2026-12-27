from frappe.rate_limiter import rate_limit

# Calls an hour, for each signed-in user, or for each address when nobody is signed in. A field team
# shares one address, and an open survey saves its draft at every pause, so the numbers are far above
# what a team needs. A device that is told to wait keeps its work and tries again (useWAL.js).
READS = 6000
DRAFTS = 6000
SUBMISSIONS = 2000
UPLOADS = 1000


def hourly_limit(limit):
	"""Frappe's own rate limit, counted by user and by address for a Guest."""
	return rate_limit(limit=limit, seconds=60 * 60, user_based=True)
