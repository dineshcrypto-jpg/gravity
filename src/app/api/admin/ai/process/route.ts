import { NextRequest, NextResponse } from "next/server";
import { isAdminRequestAuthorized } from "@/lib/adminAuth";

interface CategoryOption {
  id: string;
  name: string;
}

interface VarietySummary {
  id?: string;
  name?: string;
  label: string;
  weight?: string | null;
  price: number;
  image_url?: string | null;
  is_in_stock?: boolean;
}

interface ExistingProductSummary {
  id: string;
  name: string;
  price: number;
  weight?: string | null;
  category_id: string;
  is_in_stock: boolean;
  varieties?: VarietySummary[];
}

interface ProcessRequestBody {
  imageBase64?: string;
  imageMimeType?: string;
  videoBase64?: string;
  videoMimeType?: string;
  audioBase64?: string;
  audioMimeType?: string;
  textPrompt?: string;
  categories?: CategoryOption[];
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

function findBestMatchingProduct(
  name: string,
  transcript: string,
  existingProducts: ExistingProductSummary[]
): ExistingProductSummary | null {
  const cleanName = (name || "").toLowerCase().trim();
  const cleanTranscript = (transcript || "").toLowerCase().trim();
  const tokens = Array.from(
    new Set([...cleanName.split(/[\s,._-]+/), ...cleanTranscript.split(/[\s,._-]+/)])
  ).filter(
    (t) =>
      t.length >= 3 &&
      !["the", "and", "for", "with", "packet", "pack", "irukka", "available", "product"].includes(t)
  );

  let bestMatch: ExistingProductSummary | null = null;
  let highestScore = 0;

  for (const prod of existingProducts) {
    const prodName = prod.name.toLowerCase();
    let score = 0;

    if (prodName === cleanName) score += 100;
    else if (prodName.includes(cleanName) || cleanName.includes(prodName)) score += 60;

    for (const t of tokens) {
      if (prodName.includes(t)) score += 25;
      if (prod.varieties?.some((v) => v.label?.toLowerCase().includes(t))) score += 15;
    }

    const isSalt =
      cleanName.includes("kristal") || cleanName.includes("salt") ||
      cleanTranscript.includes("kristal") || cleanTranscript.includes("salt");
    if (isSalt && (prodName.includes("salt") || prodName.includes("kristal") || prodName.includes("crystal"))) {
      score += 40;
    }

    const isPaniPuri =
      cleanName.includes("pani") || cleanName.includes("puri") ||
      cleanTranscript.includes("pani") || cleanTranscript.includes("puri");
    if (isPaniPuri && (prodName.includes("pani") || prodName.includes("puri") || prodName.includes("golgappa"))) {
      score += 40;
    }

    if (score > highestScore && score >= 20) {
      highestScore = score;
      bestMatch = prod;
    }
  }

  return bestMatch;
}

export const maxDuration = 60;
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
    const body: ProcessRequestBody = await req.json();
    const {
      imageBase64,
      imageMimeType,
      videoBase64,
      videoMimeType,
      audioBase64,
      audioMimeType,
      textPrompt,
      categories = [],
      existingProducts = [],
    } = body;

    if (!imageBase64 && !videoBase64 && !audioBase64 && !textPrompt?.trim()) {
      return NextResponse.json(
        { error: "Please provide at least a photo, video, voice recording, or text instruction." },
        { status: 400 }
      );
    }

    const parts: Array<Record<string, unknown>> = [];

    const systemInstruction = `You are "Dude", the smart AI store assistant for KSN Super Store.
Your job is to inspect the product photo/video and/or listen to the store owner's voice (Tamil/English/Tanglish).

IMPORTANT: You must detect ALL products visible in the image or video — not just one. If the owner shows salt, biscuit, chips, soap, all at once, return ALL of them as separate entries in the "products" array.

For EACH detected product:
1. CHECK AVAILABILITY: Check whether it already exists in KSN Store inventory (Existing Products list).
   - If found: set action="update", is_available_in_store=true, matched_product_id=<id>. Include ALL existing varieties.
   - If new: set action="create", is_available_in_store=false, matched_product_id=null.

2. VARIETIES:
   - ONLY include varieties if the product ACTUALLY has different varieties or pack sizes (either visible in the photo/video, explicitly spoken/typed by the owner, or already listed in Existing Store Products).
   - If the product has NO varieties (single item/bottle/pack), set "varieties": [].
   - NEVER invent, hallucinate, or guess fake varieties (such as 500ml, 1L, 2L, 5L) if they are not real, not in the store, or not mentioned by the owner!

3. LANGUAGE: Understand Tamil, English, Tanglish. Transcribe owner's voice in "transcript".

4. NO NUMERIC STOCK COUNT — only boolean is_in_stock.

Return ONLY valid JSON with this exact schema (always an array, even for 1 product):
{
  "transcript": string,
  "products": [
    {
      "action": "create" | "update",
      "is_available_in_store": boolean,
      "matched_product_id": string | null,
      "summary": string,
      "product": {
        "name": string,
        "category_id": string,
        "price": number,
        "weight": string,
        "description": string,
        "offer": string,
        "image_url": string | null,
        "is_in_stock": boolean,
        "varieties": [
          {
            "id": string | null,
            "name": string,
            "label": string,
            "weight": string,
            "price": number,
            "image_url": string | null,
            "is_in_stock": boolean
          }
        ]
      }
    }
  ]
}

Available Categories:
${JSON.stringify(categories)}

Existing Store Products & Varieties (check availability against these):
${JSON.stringify(
  existingProducts.map((p) => ({
    id: p.id,
    name: p.name,
    price: p.price,
    weight: p.weight,
    category_id: p.category_id,
    is_in_stock: p.is_in_stock,
    varieties: p.varieties?.map((v) => ({
      id: v.id,
      name: v.name,
      label: v.label,
      weight: v.weight,
      price: v.price,
      image_url: v.image_url,
      is_in_stock: v.is_in_stock,
    })),
  }))
)}
`;

    parts.push({ text: systemInstruction });

    if (textPrompt?.trim()) {
      parts.push({ text: `Owner's typed instruction: ${textPrompt.trim()}` });
    }

    if (imageBase64) {
      const parsed = stripDataUrlPrefix(imageBase64);
      parts.push({
        inlineData: {
          mimeType: parsed.mimeType || imageMimeType || "image/jpeg",
          data: parsed.data,
        },
      });
    }

    if (videoBase64) {
      const parsed = stripDataUrlPrefix(videoBase64);
      parts.push({
        inlineData: {
          mimeType: parsed.mimeType || videoMimeType || "video/mp4",
          data: parsed.data,
        },
      });
    }

    if (audioBase64) {
      const parsed = stripDataUrlPrefix(audioBase64);
      parts.push({
        inlineData: {
          mimeType: parsed.mimeType || audioMimeType || "audio/webm",
          data: parsed.data,
        },
      });
    }

    // Try gemini-3.5-flash-lite first (fast), then fall back to gemini-3.8-flash
    const candidateModels = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];
    interface GeminiResponse {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
      error?: { message?: string };
    }
    let geminiData: GeminiResponse | null = null;
    let lastError = "";

    for (const model of candidateModels) {
      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const controller = new AbortController();
        // Longer timeout for video (60s), shorter for images (15s)
        const timeoutMs = videoBase64 ? 60000 : 15000;
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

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
        const json: GeminiResponse = await res.json();
        if (res.ok && json?.candidates?.[0]?.content?.parts?.[0]?.text) {
          geminiData = json;
          break;
        }

        lastError = json?.error?.message || `Model ${model} returned status ${res.status}`;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : `Failed to connect to ${model}`;
        lastError = msg;
      }
    }

    if (!geminiData) {
      return NextResponse.json(
        { error: lastError || "Dude AI is currently busy. Please try again." },
        { status: 502 }
      );
    }

    const rawText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return NextResponse.json(
        { error: "Dude could not understand the input. Please try again." },
        { status: 502 }
      );
    }

    const parsedResult = JSON.parse(rawText);

    // Handle both old single-product format and new multi-product format
    let productsArray: Array<{
      action: string;
      is_available_in_store: boolean;
      matched_product_id: string | null;
      summary: string;
      product: {
        name: string;
        category_id: string;
        price: number;
        weight: string;
        description: string;
        offer: string;
        image_url: string | null;
        is_in_stock: boolean;
        varieties: Array<{
          id: string | null;
          name: string;
          label: string;
          weight: string;
          price: number;
          image_url: string | null;
          is_in_stock: boolean;
        }>;
      };
    }>;

    if (Array.isArray(parsedResult.products)) {
      productsArray = parsedResult.products;
    } else if (parsedResult.product) {
      // Old single-product format fallback
      productsArray = [{
        action: parsedResult.action || "create",
        is_available_in_store: parsedResult.is_available_in_store || false,
        matched_product_id: parsedResult.matched_product_id || null,
        summary: parsedResult.summary || "",
        product: parsedResult.product,
      }];
    } else {
      productsArray = [];
    }

    const transcript = parsedResult.transcript || textPrompt || "";

    // For each detected product, run the fuzzy inventory matcher if no match was found by Gemini
    const enrichedProducts = productsArray.map((entry) => {
      if (!entry.matched_product_id) {
        const bestMatch = findBestMatchingProduct(
          entry.product?.name || "",
          transcript,
          existingProducts
        );

        if (bestMatch) {
          entry.matched_product_id = bestMatch.id;
          entry.is_available_in_store = true;
          entry.action = "update";
          entry.summary = `✅ Found in KSN Store: "${bestMatch.name}" (${bestMatch.varieties?.length || 0} varieties)`;
          if (!entry.product.category_id) {
            entry.product.category_id = bestMatch.category_id;
          }
          if (bestMatch.varieties && bestMatch.varieties.length > 0) {
            entry.product.varieties = bestMatch.varieties.map((v) => ({
              id: v.id || null,
              name: v.name || "",
              label: v.label || v.name || "",
              weight: v.weight || "",
              price: v.price,
              image_url: v.image_url || null,
              is_in_stock: v.is_in_stock !== false,
            }));
          }
        }
      }
      return entry;
    });

    return NextResponse.json({ success: true, data: { transcript, products: enrichedProducts } });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to process AI request.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
