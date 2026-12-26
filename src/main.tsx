import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "@xterm/xterm/css/xterm.css";
import "./index.css";
import { connectAlerts } from "./lib/alerts";
import { connect } from "./lib/native";
import { connectRunner, watchQuiet } from "./lib/runner";
import { findAgents } from "./lib/models";
import { restore } from "./lib/store";
import { connectTerminals } from "./lib/terminals";
import { keepUpdated } from "./lib/updates";

connect()
  .then(connectRunner)
  .then(connectTerminals)
  .then(restore)
  .then(connectAlerts)
  .then(() => (keepUpdated(), findAgents(), watchQuiet()));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
