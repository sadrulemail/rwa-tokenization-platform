"use client";

import { useState } from "react";
import { isAddress } from "viem";

import { useI18n } from "@/lib/i18n";
import { useRegister } from "@/lib/queries";
import { Field, Input, Select } from "./ui";

/**
 * Lets staff choose whose statement or certificate to open: a list of investors for compliance and
 * admins, or a wallet address for treasury, which cannot read the register.
 */
export function InvestorPicker({ wallet, onChange, canList }: { wallet: string; onChange: (w: string) => void; canList: boolean }) {
  const { t } = useI18n();
  const register = useRegister(canList);
  const [typed, setTyped] = useState(wallet);
  if (canList && register.data) {
    return (
      <Field label={t("st.investor")}>
        <Select value={wallet.toLowerCase()} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t("st.pickInvestor")}</option>
          {register.data.map((r) => (
            <option key={r.wallet} value={r.wallet}>
              {r.fullName ?? r.wallet}
            </option>
          ))}
        </Select>
      </Field>
    );
  }
  return (
    <Field label={t("st.investorWallet")}>
      <Input
        value={typed}
        placeholder="0x…"
        onChange={(e) => {
          const next = e.target.value.trim();
          setTyped(next);
          if (isAddress(next)) onChange(next);
        }}
      />
    </Field>
  );
}
