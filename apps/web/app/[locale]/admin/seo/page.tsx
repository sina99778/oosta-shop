import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { SeoCenter } from "@/components/admin/seo-center";
export default async function SeoPage({params}:{params:Promise<{locale:string}>}){
 const {locale}=await params;
 if(!isLocale(locale))notFound();
 return <SeoCenter locale={locale}/>;
}
