import type { Rect } from "../../components/pdf/fieldGeometry";

export type Recipient = { id: number; name: string; email: string; status?: string;
  delivery_status?: "accepted" | "failed" | "unconfirmed" | null; };
export type Field = Rect & {
  value_group_id?: string | null;
  recipient_id: number;
  field_type: string;
  page_number: number;
  required: boolean;
};
export type Box = Field & { key: string };
export type PrepareDetail = {
  prior_signatures?:{field_id:number;recipient:string;page:number;method:string;text?:string}[];
  version:number; revision_of?:number; parent_status?:string; replacement?:number; change_summary?:string;
  layout_revision: string;
  source_document_id?: number;
  completed_sha256?: string | null;
  email_subject: string | null;
  email_message: string | null;
  expires_at: string | null;
  title: string;
  status: string;
  original: null | { page_count: number };
  recipients: Recipient[];
  fields: Field[];
};
