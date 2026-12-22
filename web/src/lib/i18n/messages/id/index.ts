import type { MessageDict } from "../../types";
import { api } from "./api";
import { app } from "./app";
import { background } from "./background";
import { chat } from "./chat";
import { cliSessions } from "./cliSessions";
import { common } from "./common";
import { docStudio } from "./docStudio";
import { documents } from "./documents";
import { explorer } from "./explorer";
import { git } from "./git";
import { icons } from "./icons";
import { language } from "./language";
import { nav } from "./nav";
import { preview } from "./preview";
import { projectContext } from "./projectContext";
import { problems } from "./problems";
import { reports } from "./reports";
import { review } from "./review";
import { settings } from "./settings";
import { settingsAdvanced } from "./settingsAdvanced";
import { settingsLlmCatalog } from "./settingsLlmCatalog";
import { templates } from "./templates";
import { terminal } from "./terminal";
import { tests } from "./tests";
import { tickets } from "./tickets";
import { workflow } from "./workflow";
import { worktree } from "./worktree";

export const id: MessageDict = {
  ...common,
  ...nav,
  ...language,
  ...app,
  ...chat,
  ...cliSessions,
  ...docStudio,
  ...documents,
  ...explorer,
  ...templates,
  ...git,
  ...icons,
  ...review,
  ...reports,
  ...problems,
  ...settings,
  ...settingsAdvanced,
  ...settingsLlmCatalog,
  ...terminal,
  ...tests,
  ...tickets,
  ...workflow,
  ...worktree,
  ...api,
  ...preview,
  ...projectContext,
  ...background,
};
