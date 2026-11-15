import { BRAND_NAME, OPERATOR_NAME, SUPPORT_EMAIL } from "@/lib/env";

/** Operator, support contact and the risk warning an investment platform shows on every page. */
export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="mt-6 border-t border-slate-200 bg-white print:hidden">
      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 text-xs leading-relaxed text-slate-500 sm:px-6 md:grid-cols-3">
        <div>
          <p className="text-sm font-semibold text-slate-800">{BRAND_NAME}</p>
          <p className="mt-1">
            {OPERATOR_NAME ? `Operated by ${OPERATOR_NAME}.` : "Tokenized real estate, private credit and fund shares."}
          </p>
          {SUPPORT_EMAIL && (
            <p className="mt-1">
              Investor support:{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-teal-700 hover:underline">
                {SUPPORT_EMAIL}
              </a>
            </p>
          )}
        </div>
        <div className="md:col-span-2">
          <p className="font-semibold text-slate-700">Risk warning</p>
          <p className="mt-1">
            Tokenized securities are not bank deposits and are not covered by deposit protection. Their value can fall
            as well as rise, income is not guaranteed, and shares may be hard to sell before an asset is redeemed or
            retired. Shares are offered only to verified investors in eligible jurisdictions and investor categories.
          </p>
          <p className="mt-2">
            Settlement is in a USDC-style stablecoin. Shares are ERC-20 tokens with ERC-3643 style transfer controls;
            each asset&apos;s deed is an ERC-721 token held by its custodian. © {year} {OPERATOR_NAME || BRAND_NAME}.
          </p>
        </div>
      </div>
    </footer>
  );
}
