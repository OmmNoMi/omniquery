#!/usr/bin/env python3
"""Check a pull request description before opening it: python3 scripts/check_pr.py body.md

GitHub cannot refuse a half-filled template, so this does. It follows
.github/PULL_REQUEST_TEMPLATE.md: every section answered, and proof of what changed.
"""

import re
import sys
from pathlib import Path

TEMPLATE = Path(__file__).parent.parent / ".github" / "PULL_REQUEST_TEMPLATE.md"


def sections(text):
	text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
	parts = re.split(r"^## (.+)$", text, flags=re.M)
	return {title.strip(): body.strip() for title, body in zip(parts[1::2], parts[2::2], strict=True)}


def problems(body):
	found, empty = sections(body), sections(TEMPLATE.read_text())
	missing = [title for title in empty if found.get(title, "") in ("", empty[title])]
	yield from (f'"{title}" is not filled in.' for title in missing)
	if not re.search(r"\b(Closes|Fixes|Part of) #\d+", body):
		yield 'No linked issue. Write "Closes #12", or "Part of #12".'
	proof = found.get("Before and after", "")
	if not re.search(r"!\[[^\]]+\]\([^)]+\)|<img [^>]*src=", proof) and not re.search(r"No screen changed:\s*\S", proof):
		yield 'No pictures. Add them, or write "No screen changed:" with the test output.'
	for step in ("Sign in as", "Do", "You should see"):
		if not re.search(rf"\*\*{step}:\*\*[ \t]*\S", found.get("How to check it", "")):
			yield f'"How to check it" does not say "{step}".'
	yield from (f"Not ticked: {line}" for line in re.findall(r"^- \[ \] (.+)$", body, flags=re.M))


if __name__ == "__main__":
	if len(sys.argv) != 2:
		sys.exit(__doc__)
	errors = list(problems(Path(sys.argv[1]).read_text()))
	print("\n".join(errors) or "Ready to open.")
	sys.exit(bool(errors))
