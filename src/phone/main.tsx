import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { begin } from "./link";
import "./phone.css";

const dark = matchMedia("(prefers-color-scheme: dark)");
const paint = () => (document.documentElement.dataset.theme = dark.matches ? "dark" : "light");
paint();
dark.addEventListener("change", paint);
begin();

ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
