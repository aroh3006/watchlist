import { requireUser } from "@/lib/session";
import { SecuritySection } from "@/components/security/SecuritySection";

export const metadata = { title: "Security" };

export default async function SecurityPage() {
  await requireUser();

  return (
    <div className="py-6 md:py-8 px-4 md:px-8 max-w-5xl mx-auto">
      <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight mb-6 md:mb-8">Security</h1>
      <section className="rounded-xl2 border border-border bg-bg-raised p-4 md:p-8">
        <SecuritySection />
      </section>
    </div>
  );
}
