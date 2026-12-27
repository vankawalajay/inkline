import { NextResponse } from "next/server";
import readXlsxFile from "read-excel-file/node";
import { createClient } from "@/lib/supabase/server";
import { sheetsToParsedXlsx } from "@/lib/xlsx-import";

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const formData = await req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  }
  if (file.size > 20 * 1024 * 1024) {
    return NextResponse.json({ error: "File is too large (20MB max)." }, { status: 413 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  let sheets: { sheet: string; data: unknown[][] }[];
  try {
    sheets = await readXlsxFile(buffer);
  } catch (err) {
    return NextResponse.json(
      { error: `Couldn't read this Excel file: ${err instanceof Error ? err.message : "unknown error"}` },
      { status: 422 },
    );
  }

  const parsed = sheetsToParsedXlsx(sheets);
  if (parsed.sheetNames.every((name) => parsed.sheetsByName[name].rows.length === 0)) {
    return NextResponse.json({ error: "No data rows found in this Excel file" }, { status: 422 });
  }

  return NextResponse.json(parsed);
}
