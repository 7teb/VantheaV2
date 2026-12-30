import { attachment_limits } from "../../shared/ipc/media.ts";
import { api } from "../api/bridge.ts";
import { error_text } from "../api/error-text.ts";
import { random_id } from "../api/random-id.ts";
import { t } from "../i18n/index.ts";
import { draft_of, put_upload, remove_upload, set_error, upload_draft_key, type DraftUpload } from "./chat-drafts.ts";
import { composer_store } from "./composer.ts";
import { model_source } from "./model-source.ts";

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

export const discard_ids = (ids: string[]) => {
  if (ids.length === 0) {
    return;
  }
  api.invoke("attachments:discard", ids).catch((error: unknown) => console.error(`[composer] attachments:discard failed for ${ids.join(", ")}`, error));
};

export const revoke_previews = (uploads: DraftUpload[]) => {
  for (const upload of uploads) {
    if (upload.preview) {
      URL.revokeObjectURL(upload.preview);
    }
  }
};

export const discard_upload = (key: string, upload_key: string) => {
  const upload = draft_of(composer_store.get(), key).uploads.find((entry) => entry.key === upload_key);
  if (!upload) {
    return;
  }
  composer_store.update((state) => remove_upload(state, key, upload_key));
  revoke_previews([upload]);
  discard_ids(upload.attachment ? [upload.attachment.id] : []);
};

const upload_one = async (key: string, file: File) => {
  const image = file.type.startsWith("image/");
  const name = file.name || (image ? "image.png" : "file.txt");
  const limit = image ? attachment_limits.image_bytes : attachment_limits.file_bytes;
  if (file.size > limit) {
    composer_store.update((state) => set_error(state, key, t("composer.too_large", { name, limit: megabytes(limit) })));
    return;
  }
  const upload_key = random_id();
  const base: DraftUpload = { key: upload_key, name, size: file.size, image, status: "uploading", attachment: null, preview: image ? URL.createObjectURL(file) : null };
  composer_store.update((state) => put_upload(state, key, base));
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const source = image ? await model_source(file) : null;
    const source_path = api.file_path(file);
    const attachment = await api.invoke("attachments:save", {
      name,
      mime: file.type || "text/plain",
      bytes,
      ...(source ? { model_source: source } : {}),
      ...(source_path ? { source_path } : {}),
    });
    const holder = upload_draft_key(composer_store.get(), upload_key);
    if (holder === null) {
      discard_ids([attachment.id]);
      return;
    }
    composer_store.update((state) => put_upload(state, holder, { ...base, image: attachment.kind === "image", status: "ready", attachment }));
  } catch (error) {
    console.error(`[composer] attachments:save failed for ${name} (${file.size} bytes)`, error);
    revoke_previews([base]);
    const holder = upload_draft_key(composer_store.get(), upload_key) ?? key;
    composer_store.update((state) => set_error(remove_upload(state, holder, upload_key), holder, t("composer.upload_failed", { name, error: error_text(error) })));
  }
};

export const attach_files = async (key: string, files: File[]) => {
  const room = attachment_limits.max_files - draft_of(composer_store.get(), key).uploads.length;
  if (files.length > room) {
    composer_store.update((state) => set_error(state, key, t("composer.max_files", { n: attachment_limits.max_files })));
  }
  await Promise.all(files.slice(0, Math.max(0, room)).map((file) => upload_one(key, file)));
};
