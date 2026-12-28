import { createRouter, createWebHistory } from "vue-router";

// The PWA's addresses: the catalog, a project page and a survey (#38). App.vue shows the page from
// the session (composables/useSurveyApp.js), which also holds the interview, so a route has no
// component of its own. Everything after project/ is the project's ID and any other path is a
// survey's, as omniquery/www/omniquery.py reads them.
const component = { render: () => null };

const routes = [
  { path: "/", name: "catalog", component },
  { path: "/project", redirect: { name: "catalog" } },
  { path: "/project/:projectId(.+)", name: "project", component },
  // a public survey's link (hooks.py), which is outside the router's base
  { path: "/survey/:surveyName(.+)", redirect: ({ params }) => ({ name: "survey", params }) },
  { path: "/:surveyName(.+)", name: "survey", component },
];

export const createAppRouter = () => createRouter({ history: createWebHistory("/omniquery"), routes });

export const catalogRoute = () => ({ name: "catalog" });
export const projectRoute = (projectId) => ({ name: "project", params: { projectId } });
export const surveyRoute = (surveyName) => ({ name: "survey", params: { surveyName } });

// The first page's route. The server resolved a survey's slug or title to its name, so its IDs come
// before the path. The shell the service worker serves offline was rendered for /omniquery and boots
// no IDs, so there the path decides.
export function bootRoute(boot, current) {
  if (boot?.initial_project_id) return projectRoute(boot.initial_project_id);
  if (boot?.initial_survey_id) return surveyRoute(boot.initial_survey_id);
  return current;
}
