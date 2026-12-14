import { NextRequest, NextResponse } from "next/server";
import { isAdminRequestAuthorized } from "@/lib/adminAuth";

interface VarietySummary {
  id: string;
  name?: string;
  label: string;
  weight?: string | null;
  price: number;
}

interface ExistingProductSummary {
  id: string;
  name: string;
  weight?: string | null;
  varieties?: VarietySummary[];
}

interface BulkPhotoRequestBody {
  imageBase64: string;
  imageMimeType?: string;
  originalFilename?: string;
  existingProducts?: ExistingProductSummary[];
}

function stripDataUrlPrefix(input: string): { data: string; mimeType?: string } {
  const base64Marker = ";base64,";
  const markerIndex = input.indexOf(base64Marker);
  if (input.startsWith("data:") && markerIndex !== -1) {
    const rawMime = input.slice(5, markerIndex);
    const cleanMime = rawMime.split(";")[0];
    return {
      mimeType: cleanMime,
      data: input.slice(markerIndex + base64Marker.length),
    };
  }
  return { data: input };
}

function sanitizeSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || `product-${Date.now()}`
  );
}

export const maxDuration = 30;
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!isAdminRequestAuthorized(req)) {
    return NextResponse.json(
      { error: "Unauthorized. Please log in to Admin Dashboard first." },
      { status: 401 }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is missing in .env.local." },
      { status: 500 }
    );
  }

  try {
    const body: BulkPhotoRequestBody = await req.json();
    const {
      imageBase64,
      imageMimeType,
      originalFilename = "",
      existingProducts = [],
    } = body;

    if (!imageBase64) {
      return NextResponse.json({ error: "imageBase64 is required" }, { status: 400 });
    }

    const parsed = stripDataUrlPrefix(imageBase64);
    const mimeType = parsed.mimeType || imageMimeType || "image/jpeg";

    const prompt = `You are "Dude", the smart AI assistant for KSN Super Store.
Inspect this product photo and match it to the best existing product (and specific variety/size if applicable) from the store inventory below.

Also generate a clean, descriptive lowercase kebab-case filename (NO extension) for storing this photo in the Supabase bucket (e.g., "parachute-jasmine-oil-200ml" or "aachi-chilli-powder-500g").
Original file hint: "${originalFilename}"

Return ONLY valid JSON with this exact schema:
{
  "detected_name": string,
  "suggested_filename": string,
  "matched_product_id": string | null,
  "matched_variety_id": string | null,
  "confidence": "high" | "medium" | "low"
}

Store Inventory:
${JSON.stringify(
  existingProducts.map((p) => ({
    id: p.id,
    name: p.name,
    weight: p.weight,
    varieties: p.varieties?.map((v) => ({
      id: v.id,
      name: v.name,
      label: v.label,
      weight: v.weight,
    })),
  }))
)}
`;

    const parts = [
      { text: prompt },
      {
        inlineData: {
          mimeType,
          data: parsed.data,
        },
      },
    ];

    const candidateModels = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];
    let rawText = "";
    let lastError = "";

    for (const model of candidateModels) {
      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 15000);

        const res = await fetch(geminiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: "application/json",
            },
          }),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);
        const json = await res.json();
        const candidateText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (res.ok && candidateText) {
          rawText = candidateText;
          break;
        }
        lastError = json?.error?.message || `Status ${res.status}`;
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : "Request failed";
      }
    }

    if (!rawText) {
      return NextResponse.json(
        { error: lastError || "Dude AI could not process this photo." },
        { status: 502 }
      );
    }

    const parsedJson = JSON.parse(rawText);
    const detectedName = String(parsedJson.detected_name || "Product").trim();
    const suggestedFilename = sanitizeSlug(
      String(parsedJson.suggested_filename || detectedName)
    );

    const matchedProduct = existingProducts.find(
      (p) => p.id === parsedJson.matched_product_id
    );
    const matchedVariety = matchedProduct?.varieties?.find(
      (v) => v.id === parsedJson.matched_variety_id
    );

    return NextResponse.json({
      detected_name: detectedName,
      suggested_filename: suggestedFilename,
      matched_product_id: matchedProduct ? matchedProduct.id : null,
      matched_variety_id: matchedVariety ? matchedVariety.id : null,
      confidence: parsedJson.confidence || "medium",
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to analyze photo";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
