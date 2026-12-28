import { createApp } from "vue";
import App from "./App.vue";
import "./styles/main.css";
import { createAppRouter } from "./router";
import { registerServiceWorker } from "./utils/serviceWorker";

window.addEventListener("load", () => registerServiceWorker());

const app = createApp(App);
app.use(createAppRouter());
app.mount("#app");
