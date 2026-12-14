import ProductGridWithFilters from "@/components/ProductGridWithFilters";
import { supabase } from "@/lib/supabase";
import { deduplicateProducts } from "@/lib/deduplicate";
import { sortCategories } from "@/lib/categories";
import { Product, Category } from "@/types/database";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AllProductsPage() {
  let products: Product[] = [];
  let categories: Category[] = [];

  try {
    const [productsRes, categoriesRes] = await Promise.all([
      supabase
        .from("products")
        .select("*, varieties(*), categories(*)")
        .order("name"),
      supabase
        .from("categories")
        .select("*")
        .order("name"),
    ]);

    if (productsRes.data) {
      const visibleData = productsRes.data.filter((item: any) => !item.categories?.is_hidden);
      products = deduplicateProducts(visibleData);
    }

    if (categoriesRes.data) {
      categories = sortCategories(categoriesRes.data.filter((c: Category) => !c.is_hidden));
    }
  } catch (error) {
    console.error("Error fetching all products:", error);
  }

  return (
    <main className="min-h-screen bg-gray-50 py-8 md:py-12">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
        <ProductGridWithFilters
          initialProducts={products}
          categories={categories}
          title="All Products"
          subtitle={`Explore our complete store collection (${products.length} products).`}
          showCategoryFilter={true}
        />
      </div>
    </main>
  );
}
