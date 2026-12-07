"use client";

import {
  BD_DIVISIONS,
  COUNTRIES,
  NOMINEE_RELATIONSHIPS,
  OCCUPATIONS,
  RESIDENCY,
  type Residency,
  TAX_CATEGORIES,
  toAsciiDigits,
} from "@rwa/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Clock, Lock, Receipt, XCircle } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { RequireRole } from "@/components/guard";
import { useToast } from "@/components/toaster";
import { Button, Card, CardHeader, Field, Input, Notice, PageHeader, Select, Skeleton, TxLink } from "@/components/ui";
import { apiFetch, type KycApplication } from "@/lib/api";
import { countryName, digits, formatDate, formatNumber } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useOwnKyc } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { useNow } from "@/lib/use-now";

const SOURCES = [
  "EMPLOYMENT_INCOME",
  "BUSINESS_PROFITS",
  "INVESTMENTS",
  "SAVINGS",
  "REMITTANCE",
  "INHERITANCE",
  "INSTITUTIONAL_CAPITAL",
] as const;

const INSTITUTIONAL = 3;

/** Unsent form input of one wallet: named fields plus the selects the form keeps in state. */
type Draft = {
  fields: Record<string, string | boolean>;
  residency: Residency;
  country: string;
  tier: number;
  documentType: string;
  division: string;
  district: string;
};

/**
 * Drafts by wallet, held in memory only. A language switch remounts the page, and this keeps what the
 * investor typed across it (and across leaving the page) without writing personal data to browser
 * storage. A reload clears it; a successful submission removes it.
 */
const drafts = new Map<string, Draft>();

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isControl = (el: Element): el is FormControl =>
  el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;

export default function OnboardingPage() {
  return (
    <RequireRole roles={["INVESTOR"]}>
      <Onboarding />
    </RequireRole>
  );
}

function Onboarding() {
  const { t } = useI18n();
  const own = useOwnKyc();
  const now = useNow();
  const app = own.data;
  // An expired approval must be renewed with current details, so it gets the form again.
  const expired = app?.status === "APPROVED" && !!app.expiresAt && new Date(app.expiresAt).getTime() < now;
  const showForm = !app || app.status === "REJECTED" || app.status === "REVOKED" || expired;

  return (
    <>
      <PageHeader title={t("kyc.title")} description={t("kyc.body")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {own.isLoading ? <Skeleton className="h-96" /> : showForm ? <KycForm previous={app ?? null} /> : <Status app={app!} />}
        </div>
        <div className="space-y-6">
          <Card className="h-fit p-5 text-sm text-slate-600">
            <Lock className="h-5 w-5 text-teal-600" aria-hidden />
            <p className="mt-3 font-semibold text-slate-900">{t("kyc.howTitle")}</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5">
              <li>{t("kyc.how1")}</li>
              <li>{t("kyc.how2")}</li>
              <li>{t("kyc.how3")}</li>
              <li>{t("kyc.how4")}</li>
            </ol>
          </Card>
          <Card className="h-fit p-5 text-sm text-slate-600">
            <Receipt className="h-5 w-5 text-teal-600" aria-hidden />
            <p className="mt-3 font-semibold text-slate-900">{t("kyc.taxTitle")}</p>
            <p className="mt-2">{t("kyc.taxBody")}</p>
          </Card>
        </div>
      </div>
    </>
  );
}

/** Investor category in running text: lower case in English ("a retail investor"). */
function useTierText() {
  const { tx, lang } = useI18n();
  return (tier: number) => {
    const label = tx(`tier.${tier}`, String(tier));
    return lang === "en" ? label.toLowerCase() : label;
  };
}

function Status({ app }: { app: KycApplication }) {
  const { t, lang } = useI18n();
  const tierText = useTierText();
  const now = useNow();
  if (app.status === "APPROVED") {
    const daysLeft = Math.floor((new Date(app.expiresAt!).getTime() - now) / 86_400_000);
    const category = app.taxCategory != null ? TAX_CATEGORIES[app.taxCategory] : undefined;
    return (
      <Card className="p-6">
        <BadgeCheck className="h-8 w-8 text-teal-600" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold text-slate-900">{t("kyc.verifiedTitle")}</h2>
        <p className="mt-1 text-sm text-slate-600">
          {t("kyc.verifiedBody", {
            tier: tierText(app.approvedTier ?? 1),
            country: countryName(app.country.alpha2, app.country.name),
            date: formatDate(new Date(app.expiresAt!)),
          })}
        </p>
        {category && (
          <p className="mt-1 text-sm text-slate-600">
            {t("kyc.taxCategory", { category: lang === "bn" ? category.labelBn : category.label })}
          </p>
        )}
        {daysLeft <= 30 && (
          <div className="mt-4">
            <Notice tone="amber" title={t("kyc.renewalDue", { n: formatNumber(daysLeft) })}>
              {t("kyc.renewalBody")}
            </Notice>
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">
          {t("kyc.registryTx")} <TxLink hash={app.txHash} />
        </p>
      </Card>
    );
  }
  return (
    <Card className="p-6">
      <Clock className="h-8 w-8 text-amber-500" aria-hidden />
      <h2 className="mt-3 text-lg font-semibold text-slate-900">{t("kyc.reviewTitle")}</h2>
      <p className="mt-1 text-sm text-slate-600">
        {t("kyc.reviewBody", {
          date: formatDate(new Date(app.submittedAt), true),
          tier: tierText(app.requestedTier),
          result: t(`kyc.screen.${app.screening.recommendation}`),
        })}
      </p>
    </Card>
  );
}

const text = (form: FormData, name: string) => {
  const value = String(form.get(name) ?? "").trim();
  return value || undefined;
};

function KycForm({ previous }: { previous: KycApplication | null }) {
  const { t, tx, lang } = useI18n();
  const { token, refresh, me } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const draftKey = me?.wallet ?? "";
  const [draft] = useState(() => drafts.get(draftKey));
  const formRef = useRef<HTMLFormElement>(null);
  const edited = useRef(false);

  const [residency, setResidency] = useState<Residency>(draft?.residency ?? previous?.residency ?? "RESIDENT");
  const [country, setCountry] = useState(draft?.country ?? previous?.country.alpha2 ?? "BD");
  const [tier, setTier] = useState(draft?.tier ?? previous?.requestedTier ?? 1);
  const [documentType, setDocumentType] = useState(draft?.documentType ?? previous?.documentType ?? "NATIONAL_ID");
  const [division, setDivision] = useState(draft?.division ?? previous?.division ?? "");
  const [district, setDistrict] = useState(draft?.district ?? previous?.district ?? "");

  // Put back what was typed before the page was remounted.
  useLayoutEffect(() => {
    const form = formRef.current;
    if (!form || !draft) return;
    edited.current = true;
    for (const el of Array.from(form.elements)) {
      if (!isControl(el) || !el.name || !(el.name in draft.fields)) continue;
      const value = draft.fields[el.name];
      if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = value === true;
      else el.value = String(value);
    }
  }, [draft]);

  const saveDraft = useCallback(() => {
    const form = formRef.current;
    if (!form || !edited.current) return;
    const fields: Draft["fields"] = {};
    for (const el of Array.from(form.elements)) {
      if (!isControl(el) || !el.name) continue;
      fields[el.name] = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value;
    }
    drafts.set(draftKey, { fields, residency, country, tier, documentType, division, district });
  }, [draftKey, residency, country, tier, documentType, division, district]);

  // The selects held in state change after their change event, so save again once they have.
  useEffect(saveDraft, [saveDraft]);

  const resident = residency === "RESIDENT";
  const foreign = residency === "FOREIGN";
  const institution = tier === INSTITUTIONAL;
  const needsParents = !foreign && !institution;
  const documents = foreign ? ["PASSPORT"] : resident && !institution ? ["NATIONAL_ID", "PASSPORT"] : ["NATIONAL_ID", "PASSPORT", "DRIVING_LICENCE"];
  const districts = BD_DIVISIONS.find((d) => d.name === division)?.districts ?? [];
  const place = (p: { name: string; nameBn: string }) => (lang === "bn" ? p.nameBn : p.name);

  const changeResidency = (next: Residency) => {
    setResidency(next);
    if (next === "RESIDENT") setCountry("BD");
    else if (country === "BD") setCountry("");
    if (next === "FOREIGN") setDocumentType("PASSPORT");
    else if (next === "RESIDENT" && documentType === "DRIVING_LICENCE") setDocumentType("NATIONAL_ID");
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const nominees = institution
      ? []
      : [1, 2]
          .map((n) => ({
            name: text(form, `nominee${n}Name`),
            relationship: text(form, `nominee${n}Relationship`) ?? "Other",
            sharePct: Number(toAsciiDigits(text(form, `nominee${n}Share`) ?? "0")),
          }))
          .filter((n): n is { name: string; relationship: string; sharePct: number } => !!n.name);
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/kyc/applications", {
        method: "POST",
        token,
        body: {
          residency,
          fullName: text(form, "fullName"),
          fatherName: needsParents ? text(form, "fatherName") : undefined,
          motherName: needsParents ? text(form, "motherName") : undefined,
          dateOfBirth: text(form, "dateOfBirth"),
          occupation: text(form, "occupation"),
          email: text(form, "email"),
          mobile: text(form, "mobile"),
          country,
          division: resident ? division || undefined : undefined,
          district: resident ? district || undefined : undefined,
          addressLine: text(form, "addressLine"),
          permanentAddress: text(form, "permanentAddress"),
          documentType,
          documentNumber: text(form, "documentNumber"),
          tin: text(form, "tin"),
          returnFiled: form.get("returnFiled") === "on",
          boAccount: text(form, "boAccount"),
          nominees: nominees.length ? nominees : undefined,
          pepDeclared: form.get("pepDeclared") === "on",
          requestedTier: tier,
          sourceOfFunds: text(form, "sourceOfFunds"),
        },
      });
      drafts.delete(draftKey);
      toast.push({ tone: "success", title: t("kyc.submitted"), body: t("kyc.submittedBody") });
      await Promise.all([queryClient.invalidateQueries(), refresh()]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title={t("kyc.formTitle")} description={t("kyc.formBody")} />
      <form
        ref={formRef}
        onSubmit={submit}
        onChange={() => {
          edited.current = true;
          saveDraft();
        }}
        className="space-y-6 p-5"
      >
        {previous?.status === "APPROVED" && previous.expiresAt && (
          <Notice tone="amber" title={t("kyc.lapsedTitle", { date: formatDate(new Date(previous.expiresAt)) })}>
            {t("kyc.lapsedBody")}
          </Notice>
        )}
        {previous?.status === "REVOKED" && (
          <Notice tone="rose" title={t("kyc.revokedTitle")}>
            {previous.decisionReason ?? t("kyc.revokedBody")}
          </Notice>
        )}
        {previous?.status === "REJECTED" && (
          <Notice tone="rose" title={t("kyc.rejectedTitle")}>
            <span className="inline-flex items-start gap-1.5">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {previous.decisionReason}
            </span>
          </Notice>
        )}

        <Section title={t("kyc.sectionIdentity")}>
          <Field label={t("kyc.residency")}>
            <Select value={residency} onChange={(e) => changeResidency(e.target.value as Residency)}>
              {RESIDENCY.map((r) => (
                <option key={r} value={r}>
                  {t(`residency.${r}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("kyc.tier")} hint={t("kyc.tierHint")}>
            <Select
              value={tier}
              onChange={(e) => {
                const next = Number(e.target.value);
                setTier(next);
                if (resident && next !== INSTITUTIONAL && documentType === "DRIVING_LICENCE") setDocumentType("NATIONAL_ID");
              }}
            >
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {tx(`tier.${n}`, String(n))}
                </option>
              ))}
            </Select>
          </Field>
          <Wide>
            <Field label={t("kyc.fullName")} hint={institution ? t("kyc.fullNameEntity") : undefined}>
              <Input name="fullName" required minLength={2} maxLength={120} autoComplete="name" defaultValue={previous?.fullName ?? ""} />
            </Field>
          </Wide>
          {needsParents && (
            <>
              <Field label={`${t("kyc.fatherName")} *`} hint={t("kyc.parentsHint")}>
                <Input name="fatherName" required minLength={2} maxLength={120} defaultValue={previous?.fatherName ?? ""} />
              </Field>
              <Field label={`${t("kyc.motherName")} *`}>
                <Input name="motherName" required minLength={2} maxLength={120} defaultValue={previous?.motherName ?? ""} />
              </Field>
            </>
          )}
          <Field label={t("kyc.dateOfBirth")}>
            <Input name="dateOfBirth" type="date" required defaultValue={previous?.dateOfBirth ?? ""} />
          </Field>
          {!institution && (
            <Field label={t("kyc.occupation")}>
              <Select name="occupation" defaultValue={previous?.occupation ?? ""}>
                <option value="">{t("kyc.select")}</option>
                {OCCUPATIONS.map((o) => (
                  <option key={o} value={o}>
                    {t(`occupation.${o}`)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t("kyc.documentType")}>
            <Select value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
              {documents.map((d) => (
                <option key={d} value={d}>
                  {tx(`kyc.doc.${d}`, d)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("kyc.documentNumber")} hint={documentType === "NATIONAL_ID" ? t("kyc.documentHint") : undefined}>
            <Input
              name="documentNumber"
              required
              minLength={4}
              maxLength={24}
              pattern="[A-Za-z0-9০-৯ \-]+"
              inputMode={documentType === "NATIONAL_ID" ? "numeric" : "text"}
            />
          </Field>
        </Section>

        <Section title={t("kyc.sectionContact")}>
          <Field label={t("kyc.email")}>
            <Input name="email" type="email" required autoComplete="email" defaultValue={previous?.email ?? ""} />
          </Field>
          <Field label={`${t("kyc.mobile")}${resident ? " *" : ""}`} hint={t("kyc.mobileHint")}>
            <Input
              name="mobile"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required={resident}
              placeholder={resident ? "01711-234567" : "+971 50 123 4567"}
              defaultValue={previous?.mobile ?? ""}
            />
          </Field>
          <Field label={t("kyc.country")}>
            <Select value={country} onChange={(e) => setCountry(e.target.value)} disabled={resident} required>
              <option value="" disabled>
                {t("kyc.select")}
              </option>
              {COUNTRIES.filter((c) => resident || c.alpha2 !== "BD").map((c) => (
                <option key={c.alpha2} value={c.alpha2}>
                  {countryName(c.alpha2, c.name)}
                </option>
              ))}
            </Select>
          </Field>
          {resident && (
            <>
              <Field label={`${t("kyc.division")} *`}>
                <Select
                  value={division}
                  required
                  onChange={(e) => {
                    setDivision(e.target.value);
                    setDistrict("");
                  }}
                >
                  <option value="" disabled>
                    {t("kyc.select")}
                  </option>
                  {BD_DIVISIONS.map((d) => (
                    <option key={d.name} value={d.name}>
                      {place(d)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={`${t("kyc.district")} *`}>
                <Select value={district} required disabled={!division} onChange={(e) => setDistrict(e.target.value)}>
                  <option value="" disabled>
                    {t("kyc.select")}
                  </option>
                  {districts.map((d) => (
                    <option key={d.name} value={d.name}>
                      {place(d)}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Wide>
            <Field label={t("kyc.address")}>
              <Input
                name="addressLine"
                required
                minLength={5}
                maxLength={200}
                autoComplete="street-address"
                defaultValue={previous?.addressLine ?? ""}
              />
            </Field>
          </Wide>
          <Wide>
            <Field label={t("kyc.permanentAddress")}>
              <Input name="permanentAddress" minLength={5} maxLength={200} defaultValue={previous?.permanentAddress ?? ""} />
            </Field>
          </Wide>
        </Section>

        <Section title={t("kyc.sectionTax")}>
          <Field label={t("kyc.tin")} hint={t("kyc.tinHint")}>
            <Input name="tin" inputMode="numeric" maxLength={16} pattern="[0-9০-৯ \-]{12,16}" />
          </Field>
          <Field label={t("kyc.boAccount")} hint={t("kyc.boHint")}>
            <Input name="boAccount" inputMode="numeric" maxLength={20} pattern="[0-9০-৯ \-]{16,20}" />
          </Field>
          <Wide>
            <Check name="returnFiled" label={t("kyc.returnFiled")} />
          </Wide>
        </Section>

        {!institution && (
          <Section title={t("kyc.sectionNominee")} hint={t("kyc.nomineeHint")}>
            {[1, 2].map((n) => (
              <div key={n} className="grid gap-3 sm:col-span-2 sm:grid-cols-[1fr_10rem_6rem]">
                <Field label={t("kyc.nomineeName", { n: digits(String(n)) })}>
                  <Input name={`nominee${n}Name`} minLength={2} maxLength={120} />
                </Field>
                <Field label={t("kyc.relationship")}>
                  <Select name={`nominee${n}Relationship`} defaultValue={n === 1 ? "Spouse" : "Son"}>
                    {NOMINEE_RELATIONSHIPS.map((r) => (
                      <option key={r} value={r}>
                        {t(`relationship.${r}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("kyc.share")}>
                  <Input name={`nominee${n}Share`} inputMode="numeric" maxLength={3} defaultValue={n === 1 ? "100" : ""} />
                </Field>
              </div>
            ))}
          </Section>
        )}

        <Section title={t("kyc.sectionInvestment")}>
          <Field label={t("kyc.source")}>
            <Select name="sourceOfFunds" required defaultValue={previous?.sourceOfFunds ?? (residency === "NRB" ? "REMITTANCE" : "EMPLOYMENT_INCOME")}>
              {SOURCES.map((v) => (
                <option key={v} value={v}>
                  {t(`source.${v}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Wide>
            <Check name="pepDeclared" label={t("kyc.pep")} />
          </Wide>
        </Section>

        {error && <Notice tone="rose">{error}</Notice>}
        <Button type="submit" variant="accent" loading={busy}>
          {t("kyc.submit")}
        </Button>
      </form>
    </Card>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-slate-900">{title}</legend>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

const Wide = ({ children }: { children: ReactNode }) => <div className="sm:col-span-2">{children}</div>;

function Check({ name, label }: { name: string; label: string }) {
  return (
    <label className="flex items-start gap-2 text-sm text-slate-700">
      <input type="checkbox" name={name} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600" />
      <span>{label}</span>
    </label>
  );
}
