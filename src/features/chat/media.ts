import type { Attachment } from "../../../shared/chat.ts";
import { media_url } from "../../api/media-url.ts";

export const attachment_src = (attachment: Attachment) => media_url("attachment", attachment.id);

export const attachment_thumb_src = (attachment: Attachment) => media_url("attachment", attachment.model?.id ?? attachment.id);

export const image_src = (image_id: string) => media_url("image", image_id);

export const tool_image_src = (image_id: string) => media_url("attachment", image_id);

export const favicon_src = (host: string) => media_url("favicon", host);

export const format_size = (bytes: number) => {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};
