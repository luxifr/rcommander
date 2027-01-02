import type { ComponentType } from "react";
import { api } from "./client";
import { Dialog } from "./Dialog";
import { DeleteDialog, NameDialog, TransferDialog, ViewDialog } from "./FileDialogs";
import { Help } from "./Help";
import { ClearHistoryDialog, HistoryDialog, RetryAllDialog, RetryDialog, StopAllDialog, StopDialog } from "./JobDialogs";
import { keys, type App, type DialogProps, type Modal, type Title } from "./modal";
import type { Config } from "./model";
import { SettingsForm } from "./Settings";
import { UploadDialog } from "./UploadDialog";

function HelpDialog({ app }: DialogProps<"Help">) {
  return <Help mobile={app.mobile} actions={Object.entries(keys)} />;
}

function SettingsDialog({ app }: DialogProps<"Settings">) {
  return <SettingsForm config={app.config} remotes={app.remotes} busy={app.busy} preview={app.preview}
    save={file => app.submit(async () => app.setConfig(await api<Config>("config", { file }, "PUT")))} />;
}

const contents: { [T in Title]: ComponentType<DialogProps<T>> } = {
  Help: HelpDialog,
  Settings: SettingsDialog,
  History: HistoryDialog,
  "Clear history": ClearHistoryDialog,
  "Stop all": StopAllDialog,
  "Retry all": RetryAllDialog,
  Stop: StopDialog,
  Retry: RetryDialog,
  View: ViewDialog,
  Mkdir: NameDialog,
  Rename: NameDialog,
  Copy: TransferDialog,
  Move: TransferDialog,
  Delete: DeleteDialog,
  Upload: UploadDialog,
};

export function ModalDialog({ modal, app }: { modal: Modal; app: App }) {
  // The table pairs every title with a component for that modal, which TypeScript can't follow.
  const Content = contents[modal.title] as ComponentType<DialogProps<Title>>;
  return <Dialog key={modal.title} title={modal.title} close={() => { if (!app.busy) app.show(); }} error={app.error}>
    <Content modal={modal} app={app} />
  </Dialog>;
}
