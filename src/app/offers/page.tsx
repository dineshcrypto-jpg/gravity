"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import SafeImage from "@/components/SafeImage";
import { Sparkles, Gift, ArrowRight, ShoppingCart, ArrowLeft, Loader2 } from "lucide-react";
import { Offer } from "@/types/database";
import { fetchOffers, parseComboOffer } from "@/lib/offers";
import { useCart } from "@/context/CartContext";

export default function AllOffersPage() {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const { addToCart } = useCart();

  useEffect(() => {
    let mounted = true;
    const load = () => {
      fetchOffers().then((data) => {
        if (!mounted) return;
        setOffers(data.filter((o) => o.is_active !== false));
        setLoading(false);
      });
    };

    load();
    window.addEventListener("focus", load);
    window.addEventListener("storage", load);
    window.addEventListener("ksn-offers-updated", load);

    return () => {
      mounted = false;
      window.removeEventListener("focus", load);
      window.removeEventListener("storage", load);
      window.removeEventListener("ksn-offers-updated", load);
    };
  }, []);

  return (
    <main className="min-h-screen bg-gray-50 py-8 md:py-12">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="px-3 py-1 bg-amber-500 text-white rounded-full text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm">
                <Gift className="w-3.5 h-3.5" />
                Combo Offers
              </span>
              <span className="text-xs font-bold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200">
                {offers.length} Active
              </span>
            </div>
            <h1 className="text-3xl md:text-4xl font-extrabold text-gray-900 tracking-tight">
              All Combo Offers
            </h1>
            <p className="text-gray-500 text-sm mt-1">
              Bundle &amp; save with our curated combo deals.
            </p>
          </div>

          <Link
            href="/"
            className="text-[#008080] font-bold hover:text-[#006666] transition-colors flex items-center gap-1.5 text-sm"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Store
          </Link>
        </div>

        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center text-gray-500 gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-[#008080]" />
            <p className="text-sm font-bold">Loading combo offers...</p>
          </div>
        ) : offers.length === 0 ? (
          <div className="bg-white rounded-3xl border border-gray-100 p-12 text-center shadow-sm">
            <Gift className="w-12 h-12 text-amber-500 mx-auto mb-3" />
            <h2 className="text-xl font-bold text-gray-900 mb-2">No Active Combo Offers</h2>
            <p className="text-sm text-gray-500 mb-6">
              Check back soon for new bundle deals, or browse all store products.
            </p>
            <Link
              href="/products"
              className="inline-flex items-center gap-2 px-6 py-3 bg-[#008080] hover:bg-[#006666] text-white rounded-xl font-bold text-sm transition-colors"
            >
              Browse All Products
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
            {offers.map((offer, idx) => {
              const isGold = idx % 2 === 0;
              const { cleanDescription, comboMeta } = parseComboOffer(offer);
              const hasComboItems = !!(comboMeta && comboMeta.items.length > 0);
              const comboPrice = comboMeta?.combo_price ?? comboMeta?.original_price ?? 0;
              const originalPrice = comboMeta?.original_price ?? 0;
              const savings =
                originalPrice > 0 && comboPrice > 0 && originalPrice > comboPrice
                  ? originalPrice - comboPrice
                  : 0;
              const autoPct = savings > 0 ? Math.round((savings / originalPrice) * 100) : 0;
              const discountBadgeText =
                comboMeta?.discount_label?.trim() ||
                (savings > 0
                  ? autoPct > 0
                    ? `${autoPct}% OFF • Save ₹${savings.toLocaleString("en-IN")}`
                    : `Save ₹${savings.toLocaleString("en-IN")}`
                  : "10% OFF");

              const handleAddCombo = (e: React.MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                if (!comboMeta || comboPrice <= 0) return;

                const bundleLabel = comboMeta.items.map((i) => i.name).join(" + ");
                addToCart(
                  {
                    id: `combo-${offer.id}`,
                    category_id: "combo",
                    name: offer.title,
                    description: cleanDescription,
                    price: comboPrice,
                    image_url: offer.image_url || comboMeta.items[0]?.image_url || null,
                    is_in_stock: true,
                    created_at: offer.created_at || new Date().toISOString(),
                  },
                  {
                    id: `combo-var-${offer.id}`,
                    product_id: `combo-${offer.id}`,
                    name: "Combo Pack",
                    label: bundleLabel,
                    price: comboPrice,
                    image_url: offer.image_url || comboMeta.items[0]?.image_url || null,
                    is_in_stock: true,
                  },
                  1
                );
              };

              const targetHref =
                offer.link_url && offer.link_url !== "/products"
                  ? offer.link_url
                  : `/combo/${encodeURIComponent(offer.id)}`;

              return (
                <Link
                  key={offer.id}
                  href={targetHref}
                  className={`group relative rounded-3xl p-5 sm:p-6 border transition-all duration-300 overflow-hidden flex flex-col sm:flex-row items-center gap-5 shadow-sm hover:shadow-xl ${
                    isGold
                      ? "bg-gradient-to-br from-amber-50 via-orange-50/50 to-white border-amber-200/80 hover:border-amber-300"
                      : "bg-gradient-to-br from-emerald-50 via-teal-50/50 to-white border-emerald-200/80 hover:border-emerald-300"
                  }`}
                >
                  <div className="relative w-28 h-28 sm:w-32 sm:h-32 rounded-2xl overflow-hidden bg-white border border-gray-200 shrink-0 shadow-md flex items-center justify-center p-2 group-hover:scale-105 transition-transform duration-300">
                    <SafeImage
                      src={offer.image_url || comboMeta?.items[0]?.image_url || null}
                      alt={offer.title}
                      fill
                      className="object-contain p-2"
                    />
                  </div>

                  <div className="flex-1 text-center sm:text-left min-w-0">
                    <div className="flex items-center justify-center sm:justify-start gap-2 mb-2 flex-wrap">
                      <span
                        className={`px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider shadow-xs ${
                          isGold ? "bg-amber-500 text-white" : "bg-emerald-600 text-white"
                        }`}
                      >
                        {offer.badge || "COMBO OFFER"}
                      </span>
                      <span className="text-[11px] font-extrabold text-emerald-700 flex items-center gap-1 bg-emerald-100 px-2.5 py-0.5 rounded-full border border-emerald-200">
                        <Sparkles className="w-3 h-3 text-emerald-600" />
                        {discountBadgeText}
                      </span>
                    </div>

                    <h2 className="text-lg sm:text-xl font-black text-gray-900 leading-snug mb-1.5 group-hover:text-brand-600 transition-colors">
                      {offer.title}
                    </h2>
                    <p className="text-xs sm:text-sm text-gray-600 line-clamp-2 mb-2 font-medium">
                      {cleanDescription}
                    </p>
                    {hasComboItems && (
                      <p className="text-[11px] text-teal-800 font-bold mb-3 line-clamp-1">
                        Includes: {comboMeta!.items.map((i) => i.name).join(" + ")}
                      </p>
                    )}

                    {hasComboItems && comboPrice > 0 ? (
                      <div className="flex items-center justify-center sm:justify-between gap-3 flex-wrap">
                        <div className="flex items-baseline gap-2">
                          <span className="text-xl font-black text-gray-900">
                            ₹{comboPrice.toLocaleString("en-IN")}
                          </span>
                          {originalPrice > comboPrice && (
                            <span className="text-xs font-bold text-gray-400 line-through">
                              ₹{originalPrice.toLocaleString("en-IN")}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={handleAddCombo}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#008080] hover:bg-[#006666] text-white rounded-full text-xs font-extrabold shadow-sm transition-colors cursor-pointer"
                        >
                          <ShoppingCart className="w-3.5 h-3.5" />
                          Add Combo to Cart
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-brand-700 group-hover:underline">
                        <span>View Combo</span>
                        <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                      </div>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
