# ⚠️ Read this before quoting any financing figure

**WHO has revised its health-spending series for Timor-Leste (data dated 15 December 2026), and the change is large.** From
2022 onwards, estimated spending is about half what WHO published before, or less, and the share households
pay themselves is more than twice as high. **The World Bank still publishes the old figures** (checked 29 December
2026). This document uses WHO's revised series.

| 2023 | Before the revision, still shown by the World Bank | WHO, revised (data dated 15 December 2026) |
|---|---|---|
| Health spending as % of GDP | 9.60% | **5.28%** |
| Health spending per person | US$144 | **US$79** |
| Paid by households (out-of-pocket) | 6.99% | **15.6%** |
| External (donor) share | 15.3% | **0.8%** |
| Health as % of government expenditure | 9.16% | **5.6%** |

⚠️ **Do not read a trend across 2021 and 2022.** WHO left the figures up to 2021 almost unchanged, so the
series now has a break in it. Between those two years spending per person appears to fall from US$132 to US$67, and
the donor share from 30.7% to 1.7%. That is an effect of the revision, not evidence that funding collapsed. WHO's
data service does not say what was changed or why.

# Do not benchmark on health spending as a share of GDP

It is the standard move and it will lead you to the wrong conclusion here.

| Year | Health spending as % of GDP | Per person (US$) | Total (US$, approximate) |
|---|---|---|---|
| 2022 | 2.88% | 67 | 92 million |
| 2023 | 5.28% | 79 | 110 million |
| 2024 | **6.35%** | **85** | 118 million |

{{chart:financing-denominator}}

The ratio more than doubled while spending per person rose by about a quarter. The rest of the change is in the
denominator: **GDP fell by about 42% between 2022 and 2024** as oil and gas production ran down. At 6.35%,
Timor-Leste has the [highest ratio](https://ghoapi.azureedge.net/api/GHED_CHEGDP_SHA2011?$filter=TimeDim%20eq%202024) in ASEAN and the third-lowest spending per person.

**Use instead:**

- **Current health expenditure per capita: US$84.60 (2024).**
- **Domestic government health spending as a share of general government expenditure: 5.4% (2024)**, the
  [third-lowest in ASEAN](https://ghoapi.azureedge.net/api/GHED_GGHE-DGGE_SHA2011?$filter=TimeDim%20eq%202024).

These describe effort and priority. The GDP ratio, in a petroleum economy with a collapsing
denominator, mostly describes oil and gas.

*Totals are WHO's per-person figure multiplied by the World Bank population estimate. GDP is
[World Bank NY.GDP.MKTP.CD](https://api.worldbank.org/v2/country/TLS/indicator/NY.GDP.MKTP.CD?format=json): US$3.22
billion in 2022, US$1.88 billion in 2024.*

# ⚠️ Where the sources still disagree

**1. WHO and the World Bank** now give different figures for 2022 and 2023, as set out above. The World
Bank republishes WHO's series, so expect it to catch up. **Say which version you used and the date you read it.**

**2. A widely-circulated WHO figure cannot be reproduced.** WHO's own Timor-Leste profile and its 2024
SEARO SDG profile both publish health expenditure at **11.4% of GDP (2021)**. WHO's own Global Health
Observatory API returns **4.92%**, matching the World Bank.

The 4.92% figure reproduces from primitives — current health expenditure per capita × population ÷ GDP ≈ 4.91%.
The 11.44% figure implies a GDP denominator of about **US$1.56 billion** against an actual
**US$3.63 billion** — consistent with someone having used **non-oil GDP**, a known trap in Timorese
statistics. **Prefer the API figure; state your denominator explicitly whenever you quote a ratio.**

**3. WHO's Country Cooperation Strategy 2026–2030** states that *"health expenditure has declined from a
pandemic-time peak of 10% of GDP in 2020 to 6% by 2023"*. WHO's database gives **7.26%** for 2020 and, since the
revision, **5.28%** for 2023. The CCS also gives the UHC service coverage index as **52** where the
Observatory gives **48**.

**4. WHO's donor share looks too low to be the full picture.** The revised series puts external funding at 1.6% of
health spending in 2024, or about US$1.9 million. The [Global Fund's own records](https://data-service.theglobalfund.org/iati/activities-xml/TLS-C-MOH) show **US$4.2 million**
disbursed to its Timor-Leste grant that year, from one donor alone. **Do not quote the revised donor share as a
measure of donor dependence.**

# The distinctive feature: this is a free system

| Indicator | 2021 *(before the break)* | 2022 | 2023 | 2024 |
|---|---|---|---|---|
| Out-of-pocket as % of CHE | 5.9% | 17.4% | 15.6% | **15.4%** |
| Government as % of CHE | 63.4% | 80.9% | 83.6% | **82.9%** |
| External (donor) as % of CHE ⚠️ | 30.7% | 1.7% | 0.8% | **1.6%** |
| Government health spend as % of govt expenditure | 6.8% | 3.9% | 5.6% | **5.4%** |
| CHE per capita (US$) | 132.08 | 67.45 | 79.32 | **84.60** |
| UHC service coverage index | 47 | 48 | 48 | not yet published |

*CHE is current health expenditure. The four shares and the per-person figures are WHO's revised series.*

{{chart:financing-shares}}

**Government pays for more than four-fifths of health care, and households for about 15%.** That household
share is the third-lowest in ASEAN and about half the middle value across all countries ([28.7% in 2024](https://ghoapi.azureedge.net/api/GHED_OOPSCHE_SHA2011?$filter=TimeDim%20eq%202024)). It is
low, but about twice what the earlier 7% figure suggested. **Timor-Leste has no social health
insurance and public care is free at the point of delivery**, funded from taxation and petroleum revenue.

That is evidenced rather than asserted: no insurance entity appears anywhere in the 2026 State Budget
health envelope, and no social health insurance body appears among the Ministry's autonomous
institutions.

⚠️ **If your intervention design assumes user fees, co-payments, cost-recovery or insurance
reimbursement, it does not fit this country.**

{{chart:asean-oop}}

# The 2026 national health budget

*Source: [General State Budget 2026, main report, approved version](https://www.laohamutuk.org/econ/OGE26/FinalBooks/Relatorio_ENG.pdf) — Ministry of Finance, IX Constitutional
Government; copy hosted by La'o Hamutuk. Portals: [mof.gov.tl](https://www.mof.gov.tl) · [budgettransparency.gov.tl](https://budgettransparency.gov.tl)*

- **Total State Budget 2026: US$2.291 billion** (+5.2% on 2025).
- **Total health allocation: US$138.3 million** — **6.04% of the state budget**.

{{chart:budget-2026}}

**By programme:** secondary and tertiary care **US$58.5m**; primary health care **US$55.9m**. Within
primary care, the Comprehensive Primary Health Services Package is **US$27m, of which US$24m is
salaries and wages**; nutrition is US$2.4m.

# ⚠️ Two structural facts that should shape any proposal

**1. The budget is dominated by personnel costs** — *"over 50% of expenditures"* (CCS). Capital
investment is residual: WHO's own assessment is that *"investment in new facilities and infrastructure
upgrades has been minimal."*

**2. The second-largest single line in secondary and tertiary care is money leaving the country.**
**US$19.3 million** is budgeted for **overseas medical treatment and repayment of debts for specialised
services** — **14% of the entire health budget**, spent treating Timorese patients abroad.

That figure is the financial expression of the workforce finding in §6: there is no domestic specialist
training pipeline of scale, so specialist care is bought overseas. Anyone proposing to build domestic
specialist capacity should know that this is the counterfactual cost, and that it is already visible in
the national accounts.

# Pro-health taxation

WHO's health-financing work in Timor-Leste has focused on taxation rather than premiums. Tobacco tax
rose from **US$19/kg to US$50/kg**, and alcohol from **US$4.45/litre to US$8.9/litre** (CCS §2.3.1).

# How the money got here — and one strategy that has expired

Today's picture is the tail of a 25-year transition out of a system funded almost entirely from
outside. After 1999 the sector drew on the **Consolidated Fund for East Timor (CFET)**, the
**Transition Fund for East Timor (TFET)**, the UNTAET budget and a World Bank-managed trust fund, with
most of the sector's money managed by the World Bank rather than by government. WHO's series still put the donor
share at **38.0% in 2020 and 30.7% in 2021**. How far it has fallen since cannot be read from the revised figures,
for the reasons given above.

The **2002 Health Policy Framework** is where free essential services and financial protection for
vulnerable populations were first committed to. The low out-of-pocket share above is consistent
with a choice made that early.

**The Health Financing Strategy 2019–2023 set four objectives:** financial protection of the
population; more financing for unmet need across essential services, hospital care and the
communicable and non-communicable disease burden; reduced inequality in resources and service use
across territories and population groups; and better technical and allocative efficiency at system
level.

⚠️ **That strategy expired at the end of 2023, and a live search on 2026-08-28 did not surface a
published successor.** Treat that as a gap in the public record rather than as proof none exists — the
Ministry has no public informational website (see §10), so its documents are routinely undiscoverable
rather than absent. **If you are designing against a national financing framework, this is the first
thing to ask the Ministry about.**

*The historical arc, the 2002 framework and the financing strategy's objectives above are drawn from
Guterres Correia (2025). Read the ⚠️ on that row in the table below before carrying anything from it
onward.*

# Sources and refreshability

| Source | What it gives | Refreshable? |
|---|---|---|
| **WHO Global Health Expenditure Database / GHO** — [database](https://apps.who.int/nha/database) · [country view](https://data.who.int/countries/626) · API: [% of GDP](https://ghoapi.azureedge.net/api/GHED_CHEGDP_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27) · [per person](https://ghoapi.azureedge.net/api/GHED_CHE_pc_US_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27) · [out-of-pocket](https://ghoapi.azureedge.net/api/GHED_OOPSCHE_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27) · [government share](https://ghoapi.azureedge.net/api/GHED_GGHE-DCHE_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27) · [external share](https://ghoapi.azureedge.net/api/GHED_EXTCHE_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27) · [share of government expenditure](https://ghoapi.azureedge.net/api/GHED_GGHE-DGGE_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27) · [UHC index](https://ghoapi.azureedge.net/api/UHC_INDEX_REPORTED?$filter=SpatialDim%20eq%20%27TLS%27) | The full financing series above, as revised on 2026-12-15 | ✅ Annual release, ~2-year lag |
| **World Bank WDI** — [% of GDP](https://api.worldbank.org/v2/country/TLS/indicator/SH.XPD.CHEX.GD.ZS?format=json) · [per person](https://api.worldbank.org/v2/country/TLS/indicator/SH.XPD.CHEX.PC.CD?format=json) · [out-of-pocket](https://api.worldbank.org/v2/country/TLS/indicator/SH.XPD.OOPC.CH.ZS?format=json) | Republishes WHO's series. ⚠️ Still the pre-revision figures on 2026-12-29 | ✅ ~quarterly refresh |
| **[General State Budget 2026](https://www.laohamutuk.org/econ/OGE26/FinalBooks/Relatorio_ENG.pdf)** (Ministry of Finance) | Budget lines, entity allocations, programme splits | ✅ Annual, plus mid-year rectification budgets |
| World Bank, *[Leveling Up: How ASEAN Membership Can Support Timor-Leste's Economic Transformation](https://documents1.worldbank.org/curated/en/099041526055538891/pdf/P513278-2731b35e-378d-4386-ac80-2602afbc0633.pdf)* | Petroleum Fund and macro-fiscal context | One-off |
| Guterres Correia, A. (2025), *The Health System in Timor-Leste: A Historical Overview from the Portuguese Colonial Period to 25 Years of Reconstruction* — [Academia.edu](https://www.academia.edu/144290338/The_Health_System_in_Timor_Leste_A_Historical_Overview_from_the_Portuguese_Colonial_Period_to_25_Years_of_Reconstruction) | The post-1999 financing arc, the 2002 Health Policy Framework, and the objectives of the 2019–2023 financing strategy. Its author is Dean of the Faculty of Medical Sciences at UNPAZ and a senior health adviser to the Ministry. ⚠️ **Unrefereed preprint — no journal, no DOI — and its reference list contains placeholder entries that correspond to no real publication.** It is cited here for its narrative account only. No figure has been taken from it: every number in this section comes from the sources above, and its own financing figures were left out. **Do not carry its citations onward without the primary document.** | One-off |

*Financing series queried live 2026-12-29. Guterres Correia (2025) added 2026-08-28.*
