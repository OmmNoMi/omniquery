import { ALL_PROJECTS, templatesOfProject } from "./projectTemplates";

// The draft the dashboard offers to resume: the most recently saved one among the selected
// project's surveys. The catalog uses the same pick, so it does not offer that Resume a second
// time (#18). A draft of a survey no longer listed, as when a new version has replaced it, is in no
// project's list and is offered in every one: nothing else on the page leads back to it.
export function latestDraft(activeDrafts, templates, projectId) {
  let drafts = Object.values(activeDrafts || {});
  if (projectId && projectId !== ALL_PROJECTS) {
    const namesOf = (list) => new Set(list.map((t) => t.name || t.template_name));
    const listed = namesOf(templates);
    const ofProject = namesOf(templatesOfProject(templates, projectId));
    drafts = drafts.filter((d) => ofProject.has(d.template_name) || !listed.has(d.template_name));
  }
  return drafts.reduce(
    (latest, d) => (!latest || new Date(d.updated_at || 0) > new Date(latest.updated_at || 0) ? d : latest),
    null
  );
}
