export const metadata = {
  title: 'Return Policy | KART',
  description: 'Understand the return and exchange policies for purchases made on KART Campus Marketplace.',
};

export default function ReturnPolicyPage() {
  return (
    <main className="bg-white dark:bg-[#242428] min-h-screen py-12 px-4 md:px-6 font-display text-slate-900 dark:text-white transition-colors duration-300">
      <div className="max-w-3xl mx-auto">
        <header className="mb-10 text-center">
          <h1 className="text-3xl md:text-4xl font-black uppercase tracking-tight mb-3">Return & Exchange Policy</h1>
          <p className="text-slate-500 dark:text-slate-400 text-sm font-medium">Last updated: October 2026</p>
        </header>

        <div className="bg-white dark:bg-[#1E292B] rounded-3xl p-6 md:p-10 shadow-sm border border-slate-100 dark:border-white/5 space-y-8">
          <section className="space-y-3">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">1. Campus Marketplace Model</h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">
              KART is a peer-to-peer campus marketplace designed to connect verified students, faculty, and staff for local on-campus item exchanges.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">2. In-Person Inspection on Handover</h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">
              All transactions take place via campus meetup or verified campus handover. Buyers are strongly instructed to inspect, test, and verify the condition and authenticity of every product in person before confirming delivery or releasing payment.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">3. No Returns & No Exchanges (Sold As-Is)</h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">
              Because items listed on KART are second-hand or individual student listings, <strong>we do not accept returns or exchanges once an item has been inspected and accepted by the buyer</strong>. All sales are final upon completion of the handover.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">4. Order Cancellation Before Meetup</h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">
              A buyer may decline or cancel a purchase before or during the in-person meeting if the item differs significantly from the seller&apos;s description, is damaged, or fails inspection. In such cases, payment is not released to the seller.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">5. Disputes & Fraud Protection</h2>
            <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">
              If you experience fraud, counterfeit items, or a seller misconduct issue, please report the listing immediately through the KART app or contact support. We investigate reported accounts and take disciplinary action, including permanent account bans.
            </p>
          </section>

          <div className="pt-4 border-t border-slate-100 dark:border-white/5 text-sm text-slate-500 dark:text-slate-400">
            Questions regarding our policy? Visit our <a href="/faq" className="text-[#1daddd] font-semibold underline">FAQ</a> or check our <a href="/safety" className="text-[#1daddd] font-semibold underline">Campus Safety Tips</a>.
          </div>
        </div>
      </div>
    </main>
  );
}
