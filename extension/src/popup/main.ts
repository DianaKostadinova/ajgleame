import { localizePage } from "../i18n/localizePage";
import { startSettingsForm } from "./settingsForm";
import { startSubtitleFile } from "./subtitleFile";
import { startTabStatus } from "./tabStatus";
import { showUpdateNotice } from "./updateNotice";

localizePage();
startSettingsForm();
startSubtitleFile();
startTabStatus();
showUpdateNotice().catch(() => {}); // the server does not answer: the form already says so
