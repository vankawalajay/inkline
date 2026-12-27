import { NextResponse } from "next/server";
import { getDocumentProxy, extractText } from "unpdf";
import { createClient } from "@/lib/supabase/server";
import { isAppleCardStatement, parseAppleCardStatement, parseAppleSavingsStatement } from "@/lib/pdf-statement-import";

// unpdf, not pdf-parse — pdf-parse wraps pdfjs-dist's normal (worker-based)
// build, and a real deployed failure turned out to be a plain 500 with no
// JSON body (confirmed via the browser network tab), consistent with a
// worker-script-resolution throw inside a serverless function bundle (this
// project already hit a related version of that for local dev — see the
// old `serverExternalPackages` comment history in next.config.ts). unpdf
// bundles a PDF.js build specifically compiled for serverless/edge
// runtimes with no worker dependency, which is the more direct fix rather
// than continuing to patch error handling around a library not suited to
// this deployment target.

export async function POST(req: Request) {
  // Everything below is wrapped in one outer try/catch so any unexpected
  // throw always comes back as a logged, JSON error instead of Next's
  // default non-JSON error page — which is what turns a real, diagnosable
  // server error into the client's generic "couldn't reach the server"
  // fallback (its catch-all for any failed fetch/non-JSON response).
  try {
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

    const bytes = new Uint8Array(await file.arrayBuffer());
    let text: string;
    try {
      const pdf = await getDocumentProxy(bytes);
      const result = await extractText(pdf, { mergePages: true });
      text = result.text;
    } catch (err) {
      console.error("[parse-pdf-statement] unpdf extraction failed:", err);
      return NextResponse.json(
        { error: `Couldn't read PDF: ${err instanceof Error ? err.message : "unknown error"}` },
        { status: 422 },
      );
    }

    const format = isAppleCardStatement(text) ? "apple-card" : "apple-savings";
    const parsed = format === "apple-card" ? parseAppleCardStatement(text) : parseAppleSavingsStatement(text);

    if (parsed.transactions.length === 0 && parsed.statementBalance === null) {
      // Never log the text itself: it's someone's bank statement.
      console.error(`[parse-pdf-statement] No transactions or balance found (${text.length} characters extracted)`);
      return NextResponse.json(
        {
          error:
            "Couldn't find transactions in this PDF. Apple Card and Apple Savings statements are the only PDFs read so far; for other accounts, upload the CSV or Excel export instead.",
        },
        { status: 422 },
      );
    }

    // `format` feeds the importer's account detection (statement-detect.ts).
    return NextResponse.json({ ...parsed, format });
  } catch (err) {
    console.error("[parse-pdf-statement] Unhandled error:", err);
    return NextResponse.json(
      { error: `Server error reading this PDF: ${err instanceof Error ? err.message : "unknown error"}` },
      { status: 500 },
    );
  }
}
