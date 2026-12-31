import { db } from "./connection.ts";

export type Email = {
  id: string;
  sender: string;
  customer_id: string | null;
  date: string;
  subject: string;
  body_html: string;
};

export async function listEmails(): Promise<Email[]> {
  const { rows } = await db.query<Email>("SELECT id, sender, customer_id, date, subject, body_html FROM inbound_emails ORDER BY date DESC, id");
  return rows;
}

export async function findEmail(id: string): Promise<Email | null> {
  const { rows } = await db.query<Email>(
    "SELECT id, sender, customer_id, date, subject, body_html FROM inbound_emails WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}
