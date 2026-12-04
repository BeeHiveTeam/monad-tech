import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Validators — Health Score, Stake, Commission",
  description:
    "Complete list of Monad validators with health scoring, stake, commission, " +
    "observed participation, block production, and transaction volume. Sortable, " +
    "filterable by registered-only, with composite score (40% health + 40% participation + 20% recency).",
  keywords: [
    "Monad validators", "validator list", "validator health", "validator stake",
    "validator commission", "observed participation", "block production", "Nakamoto",
    "staking validators", "delegation candidates",
  ],
  alternates: {
    canonical: "https://monad-tech.com/validators",
  },
  openGraph: {
    title: "Monad Validators — Health Score & Stake Distribution",
    description:
      "Monad validator analytics, including testnet health scores, participation, " +
      "stake, commission. Filterable by registered-only.",
    url: "https://monad-tech.com/validators",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Monad Validators — Health & Stake",
    description: "Explore Monad validator stake and commission, with additional testnet participation metrics.",
  },
};

export default function ValidatorsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
