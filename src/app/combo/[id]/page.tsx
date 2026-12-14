"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import SafeImage from "@/components/SafeImage";
import {
  ChevronRight,
  ShoppingCart,
  Sparkles,
  Gift,
  Package,
  ArrowLeft,
  Loader2,
  CheckCircle2,
} from "lucide-react";
import { Offer } from "@/types/database";
import { fetchOffers, parseComboOffer } from "@/lib/offers";
import { useCart } from "@/context/CartContext";

export default function ComboDetailPage() {
  const params = useParams<{ id: string }>();
  const comboId = params?.id ? decodeURIComponent(params.id) : "";
  const { addToCart } = useCart();

  const [offer, setOffer] = useState<Offer | null>(null);
  const [loading, setLoading] = useState(true);
  const [quantity, setQuantity] = useState(1);
  const [activePhoto, setActivePhoto] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchOffers().then((list) => {
      if (!mounted) return;
      const found = list.find((o) => o.id === comboId) || null;
      setOffer(found);
      if (found) {
        const { comboMeta } = parseComboOffer(found);
        setActivePhoto(found.image_url || comboMeta?.items[0]?.image_url || null);
      }
      setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, [comboId]);

  if (loading) {
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-gray-500">
          <Loader2 className="w-8 h-8 animate-spin text-[#008080]" />
          <p className="text-sm font-bold">Loading combo offer...</p>
        </div>
      </main>
    );
  }

  if (!offer) {
    return (
      <main className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-8 md:p-12 text-center max-w-md w-full">
          <Gift className="w-12 h-12 text-amber-500 mx-auto mb-4" />
          <h1 className="text-2xl font-extrabold text-gray-900 mb-2">Combo Offer Not Found</h1>
          <p className="text-sm text-gray-500 mb-6">
            This combo offer may have ended or been removed.
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-[#008080] hover:bg-[#006666] text-white rounded-xl font-bold text-sm transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Store
          </Link>
        </div>
      </main>
    );
  }

  const { cleanDescription, comboMeta } = parseComboOffer(offer);
  const comboItems = comboMeta?.items || [];
  const originalPrice =
    comboMeta?.original_price ||
    comboItems.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
  const comboPrice = comboMeta?.combo_price ?? originalPrice;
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

  const galleryPhotos = Array.from(
    new Set(
      [offer.image_url, ...comboItems.map((i) => i.image_url)].filter(
        (img): img is string => !!img
      )
    )
  );

  const handleAddToCart = () => {
    const bundleLabel =
      comboItems.length > 0
        ? comboItems.map((i) => i.name).join(" + ")
        : offer.badge || "Combo Pack";
    const unitPrice = comboPrice > 0 ? comboPrice : 1;

    addToCart(
      {
        id: `combo-${offer.id}`,
        category_id: "combo",
        name: offer.title,
        description: cleanDescription,
        price: unitPrice,
        image_url: offer.image_url || comboItems[0]?.image_url || null,
        is_in_stock: true,
        created_at: offer.created_at || new Date().toISOString(),
      },
      {
        id: `combo-var-${offer.id}`,
        product_id: `combo-${offer.id}`,
        name: "Combo Pack",
        label: bundleLabel,
        price: unitPrice,
        image_url: offer.image_url || comboItems[0]?.image_url || null,
        is_in_stock: true,
      },
      quantity
    );
  };

  return (
    <main className="min-h-screen bg-gray-50 pb-20">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 md:pt-10">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-2 text-xs sm:text-sm text-gray-500 mb-6 flex-wrap">
          <Link href="/" className="hover:text-[#008080] font-medium transition-colors">
            Home
          </Link>
          <ChevronRight className="w-4 h-4 text-gray-400" />
          <Link href="/products" className="hover:text-[#008080] font-medium transition-colors">
            Combo Offers
          </Link>
          <ChevronRight className="w-4 h-4 text-gray-400" />
          <span className="font-bold text-gray-900 truncate max-w-[260px]">{offer.title}</span>
        </nav>

        <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-6 md:p-10">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12">
            {/* Left: Main Photo + Thumbnails */}
            <div className="space-y-4">
              <div className="relative aspect-square w-full bg-white border border-gray-100 rounded-3xl overflow-hidden flex items-center justify-center p-6 shadow-xs">
                <SafeImage
                  src={activePhoto || offer.image_url || comboItems[0]?.image_url || null}
                  alt={offer.title}
                  fill
                  className="object-contain p-4"
                />
                <span className="absolute top-4 left-4 px-3 py-1 rounded-full bg-amber-500 text-white text-xs font-black uppercase tracking-wider shadow-sm">
                  {offer.badge || "COMBO OFFER"}
                </span>
              </div>

              {galleryPhotos.length > 1 && (
                <div className="flex items-center gap-3 overflow-x-auto pb-1">
                  {galleryPhotos.map((img, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setActivePhoto(img)}
                      className={`relative w-16 h-16 rounded-xl overflow-hidden border-2 shrink-0 bg-white p-1 transition-all cursor-pointer ${
                        activePhoto === img
                          ? "border-[#008080] shadow-sm"
                          : "border-gray-200 hover:border-gray-300"
                      }`}
                    >
                      <SafeImage src={img} alt="Combo item" fill className="object-contain p-1" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Right: Combo Details & Add to Cart */}
            <div className="flex flex-col">
              <div className="flex items-center gap-2 flex-wrap mb-3">
                <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                  {discountBadgeText}
                </span>
                <span className="px-3 py-1 rounded-full bg-teal-50 text-[#008080] border border-teal-200 text-xs font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  In Stock
                </span>
              </div>

              <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-gray-900 tracking-tight mb-3">
                {offer.title}
              </h1>

              {cleanDescription && (
                <p className="text-sm sm:text-base text-gray-600 leading-relaxed mb-6">
                  {cleanDescription}
                </p>
              )}

              {/* Price */}
              <div className="flex items-baseline gap-3 mb-6 pb-6 border-b border-gray-100">
                {comboPrice > 0 && (
                  <span className="text-3xl sm:text-4xl font-black text-gray-900">
                    ₹{comboPrice.toLocaleString("en-IN")}
                  </span>
                )}
                {originalPrice > comboPrice && (
                  <span className="text-lg font-bold text-gray-400 line-through">
                    ₹{originalPrice.toLocaleString("en-IN")}
                  </span>
                )}
              </div>

              {/* Included Products List */}
              {comboItems.length > 0 && (
                <div className="mb-8">
                  <h2 className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                    <Package className="w-4 h-4 text-[#008080]" />
                    Included in this Combo ({comboItems.length} items)
                  </h2>
                  <div className="space-y-2.5">
                    {comboItems.map((item, idx) => (
                      <div
                        key={`${item.product_id}-${idx}`}
                        className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-gray-50 border border-gray-200/80"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="relative w-12 h-12 rounded-xl bg-white border border-gray-200 shrink-0 overflow-hidden p-1">
                            <SafeImage
                              src={item.image_url || offer.image_url || null}
                              alt={item.name}
                              fill
                              className="object-contain p-1"
                            />
                          </div>
                          <div className="min-w-0">
                            {item.is_custom || item.product_id.startsWith("custom-") ? (
                              <p className="text-sm font-bold text-gray-900 truncate">{item.name}</p>
                            ) : (
                              <Link
                                href={`/products/${item.product_id}`}
                                className="text-sm font-bold text-gray-900 hover:text-[#008080] truncate block"
                              >
                                {item.name}
                              </Link>
                            )}
                            {item.variety_label && item.weight && item.variety_label !== item.weight && (
                              <p className="text-xs text-gray-500 truncate">
                                {item.variety_label}
                              </p>
                            )}
                          </div>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-teal-50 border border-teal-200 text-[#008080] text-xs font-extrabold shrink-0">
                          {item.weight || item.variety_label || "Standard"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Quantity & Add to Cart */}
              <div className="flex items-center gap-4 mt-auto">
                <div className="flex items-center border-2 border-gray-200 rounded-full h-14 bg-white">
                  <button
                    type="button"
                    onClick={() => setQuantity(Math.max(1, quantity - 1))}
                    className="w-12 h-full flex items-center justify-center text-gray-500 hover:text-[#008080] font-bold cursor-pointer"
                  >
                    -
                  </button>
                  <span className="w-8 text-center font-bold text-gray-900">{quantity}</span>
                  <button
                    type="button"
                    onClick={() => setQuantity(quantity + 1)}
                    className="w-12 h-full flex items-center justify-center text-gray-500 hover:text-[#008080] font-bold cursor-pointer"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleAddToCart}
                  className="flex-1 h-14 rounded-full bg-[#008080] hover:bg-[#006666] text-white font-extrabold text-base md:text-lg flex items-center justify-center gap-2 shadow-md shadow-[#008080]/30 transition-all cursor-pointer"
                >
                  <ShoppingCart className="w-5 h-5" />
                  Add Combo to Cart
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
