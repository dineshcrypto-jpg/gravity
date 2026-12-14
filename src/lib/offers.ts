import { supabase } from "@/lib/supabase";
import { Offer } from "@/types/database";

export type ComboItem = {
  product_id: string;
  variety_id?: string | null;
  variety_label?: string | null;
  name: string;
  price: number;
  image_url?: string | null;
  weight?: string | null;
  is_custom?: boolean;
};

export type ComboMeta = {
  items: ComboItem[];
  combo_price?: number | null;
  original_price?: number | null;
  discount_label?: string | null;
};

export function parseComboOffer(offer: Offer): {
  cleanDescription: string;
  comboMeta: ComboMeta | null;
} {
  const raw = offer.description || "";
  const match = raw.match(/<!--KSN_COMBO:(.*?)-->/);
  if (!match) {
    return { cleanDescription: raw.trim(), comboMeta: null };
  }

  let comboMeta: ComboMeta | null = null;
  try {
    const parsed = JSON.parse(match[1]);
    if (parsed && Array.isArray(parsed.items)) {
      comboMeta = {
        items: parsed.items,
        combo_price: typeof parsed.combo_price === "number" ? parsed.combo_price : null,
        original_price: typeof parsed.original_price === "number" ? parsed.original_price : null,
        discount_label: typeof parsed.discount_label === "string" ? parsed.discount_label : null,
      };
    }
  } catch {}

  const cleanDescription = raw.replace(/<!--KSN_COMBO:.*?-->/g, "").trim();
  return { cleanDescription, comboMeta };
}

export function encodeComboDescription(
  description: string,
  comboMeta: ComboMeta | null
): string {
  const clean = description.replace(/<!--KSN_COMBO:.*?-->/g, "").trim();
  if (!comboMeta || comboMeta.items.length === 0) {
    return clean;
  }
  const comment = `<!--KSN_COMBO:${JSON.stringify(comboMeta)}-->`;
  return clean ? `${clean}\n${comment}` : comment;
}

// Empty by default - no fake or sample offers!
export const DEFAULT_OFFERS: Offer[] = [];

const LOCAL_STORAGE_KEY = "ksn_store_offers_cache";

function readLocalOffers(): Offer[] {
  if (typeof window === "undefined") return [];
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (cached !== null) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) {
        return parsed.filter((o) => o.id !== "offer-1" && o.id !== "offer-2");
      }
    }
  } catch {}
  return [];
}

export async function fetchOffers(): Promise<Offer[]> {
  const localOffers = readLocalOffers();

  // If table was already detected as missing in this session, return cached/empty to avoid console 404 logs
  if (typeof window !== "undefined" && sessionStorage.getItem("offers_table_missing") === "true") {
    return localOffers;
  }

  // 1. Try fetching from Supabase if table exists
  try {
    const { data, error } = await supabase
      .from("offers")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      // Table doesn't exist yet in Supabase (PGRST205)
      if (typeof window !== "undefined" && (error.code === "PGRST205" || error.message?.includes("Could not find"))) {
        sessionStorage.setItem("offers_table_missing", "true");
      }
    } else if (Array.isArray(data)) {
      if (typeof window !== "undefined") {
        sessionStorage.removeItem("offers_table_missing");
      }
      // Purge any fake sample offers if they exist
      const cleanRemote = data.filter((o) => o.id !== "offer-1" && o.id !== "offer-2");
      // Preserve any localStorage-only offers (created when Supabase write was blocked/offline)
      const remoteIds = new Set(cleanRemote.map((o) => o.id));
      const localOnly = localOffers.filter(
        (o) => o.id.startsWith("custom-offer-") && !remoteIds.has(o.id)
      );
      const merged = [...localOnly, ...cleanRemote];
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
        } catch {}
      }
      return merged;
    }
  } catch {
    // Supabase table may not exist yet, fallback to localStorage
  }

  return localOffers;
}

export async function saveOfferToDb(offer: Partial<Offer> & { id?: string }): Promise<Offer> {
  if (typeof window !== "undefined") {
    sessionStorage.removeItem("offers_table_missing");
  }
  // Clean up any fake offers first
  const current = await fetchOffers();
  const existing = offer.id ? current.find((o) => o.id === offer.id) : null;
  const isNew = !offer.id || !existing;

  const payload = {
    title: offer.title?.trim() || "Combo Offer",
    description: offer.description?.trim() || "",
    badge: offer.badge?.trim() || "COMBO OFFER",
    image_url: offer.image_url?.trim() || null,
    link_url: offer.link_url?.trim() || "/offers",
    is_active: offer.is_active ?? true,
  };

  try {
    if (isNew || offer.id?.startsWith("custom-offer-")) {
      const { data, error } = await supabase
        .from("offers")
        .insert(payload)
        .select()
        .single();
      if (!error && data) {
        // If we promoted a custom-offer-* to Supabase, remove the old local custom-offer-* entry
        if (offer.id?.startsWith("custom-offer-") && typeof window !== "undefined") {
          try {
            const cached = readLocalOffers().filter((o) => o.id !== offer.id);
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cached));
          } catch {}
        }
        syncLocalStorage(data, true);
        return data;
      }
    } else {
      const { data, error } = await supabase
        .from("offers")
        .update(payload)
        .eq("id", offer.id)
        .select()
        .single();
      if (!error && data) {
        syncLocalStorage(data, false);
        return data;
      }
    }
  } catch (err) {
    console.warn("Supabase offers table save fallback", err);
  }

  // Local storage fallback
  const fallbackOffer: Offer = {
    id: offer.id && !isNew ? offer.id : `custom-offer-${Date.now()}`,
    title: payload.title,
    description: payload.description,
    badge: payload.badge,
    image_url: payload.image_url,
    link_url: payload.link_url,
    is_active: payload.is_active,
    created_at: new Date().toISOString(),
  };

  syncLocalStorage(fallbackOffer, isNew);
  return fallbackOffer;
}

function syncLocalStorage(offer: Offer, isNew: boolean) {
  if (typeof window === "undefined") return;
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
    let list: Offer[] = cached ? JSON.parse(cached) : [];
    // Clean out fake offers
    list = list.filter((o) => o.id !== "offer-1" && o.id !== "offer-2");

    if (isNew) {
      list = [offer, ...list.filter((o) => o.id !== offer.id)];
    } else {
      list = list.map((o) => (o.id === offer.id ? offer : o));
    }
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event("ksn-offers-updated"));
  } catch {}
}

export async function deleteOfferFromDb(offerId: string): Promise<boolean> {
  try {
    await supabase.from("offers").delete().eq("id", offerId);
  } catch {}

  if (typeof window !== "undefined") {
    try {
      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      let list: Offer[] = cached ? JSON.parse(cached) : [];
      list = list.filter((o) => o.id !== offerId && o.id !== "offer-1" && o.id !== "offer-2");
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(list));
      window.dispatchEvent(new Event("ksn-offers-updated"));
    } catch {}
  }

  return true;
}
