import "./lib/frames";
import { connectWindows } from "./lib/windows";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "@xterm/xterm/css/xterm.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "./index.css";
import { connectAlerts } from "./lib/alerts";
import { connectBridge } from "./lib/bridge";
import { giveKeys } from "./lib/hosts";
import { connectTray, watchAway } from "./lib/away";
import { connect } from "./lib/native";
import { connectRunner, watchChats } from "./lib/runner";
import { findAgents } from "./lib/models";
import { loadFonts } from "./lib/fonts";
import { connectGithub } from "./lib/github";
import { connectRemote } from "./lib/remote";
import { restore } from "./lib/store";
import { connectTerminals } from "./lib/terminals";
import { comeBack, keepUpdated, settleIn } from "./lib/updates";

watchAway();
connect()
  .then(connectRunner)
  .then(connectBridge)
  .then(connectTerminals)
  .then(loadFonts)
  .then(comeBack)
  .then(restore)
  .then(giveKeys)
  .then(connectAlerts)
  .then(connectWindows)
  .then(connectTray)
  .then(settleIn)
  .then(() => (keepUpdated(), findAgents(), watchChats(), connectGithub(), connectRemote()));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
