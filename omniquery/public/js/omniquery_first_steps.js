// The first steps on Home. The server says which are done and where each one leads.
frappe.provide("omniquery");

omniquery.show_first_steps = async (box) => {
	const found = await frappe.xcall("omniquery.api.getting_started.get_first_steps");
	if (!found) return;

	const text = (value) => frappe.utils.escape_html(value);
	const done = found.steps.filter((step) => step.done).length;
	const next = found.steps.find((step) => !step.done && step.url);
	box.innerHTML = `
		<h2>${text(found.title)}<span>${__("{0} of {1} done", [done, found.steps.length])}</span></h2>
		<ol>${found.steps
			.map(
				(step, index) => `
			<li class="${step.done ? "done" : ""}">
				<span class="number" ${step.done ? `role="img" aria-label="${__("Done")}"` : 'aria-hidden="true"'}>${
					step.done ? frappe.utils.icon("check", "sm") : index + 1
				}</span>
				<strong>${text(step.title)}</strong>
				<span class="about">${text(step.description)}</span>
				${
					step === next
						? `<a class="next" href="${text(step.url)}" aria-label="${text(step.title)}">${__("Start")}</a>`
						: ""
				}
			</li>`
			)
			.join("")}</ol>`;

	// Desk opens its own links without a reload, but does not see a click from inside the block
	box.querySelector("a")?.addEventListener("click", (event) => {
		const url = event.currentTarget.getAttribute("href");
		if (event.ctrlKey || event.metaKey || event.shiftKey || !url.startsWith("/desk/")) return;
		event.preventDefault();
		frappe.set_route(url);
	});
};
