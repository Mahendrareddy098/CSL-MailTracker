export type GroupAttachmentPayload = {
  filename: string;
  contentType: string;
  contentBase64: string;
};

export type ApiRequestMessage =
  | {
      type: 'CSL_REGISTER_EMAIL';
      payload: { subject: string; recipient: string; sender: string; documentIds?: string[] };
    }
  | {
      type: 'CSL_UPLOAD_DOCUMENT';
      payload: GroupAttachmentPayload;
    }
  | {
      type: 'CSL_SEND_GROUP_EMAIL';
      payload: {
        subject: string;
        to: string[];
        cc: string[];
        bcc: string[];
        html: string;
        sender: string;
        idempotencyKey?: string;
        attachments?: GroupAttachmentPayload[];
        documentIds?: string[];
      };
    }
  | {
      type: 'CSL_FETCH_TRACKING_DATA';
      payload: { subject: string; senderViewing?: boolean };
    }
  | {
      type: 'CSL_DELETE_LATEST_VIEW';
      payload: { emailId: string };
    }
  | {
      type: 'CSL_FETCH_ALL_STATUSES';
    }
  | {
      type: 'CSL_GOOGLE_SIGN_IN';
      payload: { host: string };
    };

export type ApiResponse<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string };
