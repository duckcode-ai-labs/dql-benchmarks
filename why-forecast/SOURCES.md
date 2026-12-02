# Data sources and licences

Nothing in this folder redistributes anyone's data. `scripts/download.sh` fetches the public data into `data/why-forecast/` (ignored by git), and `generate.mjs` builds the cases from it into `work/why-forecast/` (also ignored). The repository holds only code, questions and hashes.

## Used

### UCI Online Retail II — 23 cases

- **Source:** Chen, D. (2019). Online Retail II [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D — https://archive.ics.uci.edu/dataset/502/online+retail+ii
- **Download:** https://archive.ics.uci.edu/static/public/502/online+retail+ii.zip (the spreadsheet inside: sha256 `bcbe73b35f5b7babf197fb0cb983a11f5d9ff929078d4aa53d171b1f2df2e980`, as fetched on 2 December 2026).
- **Licence:** "This dataset is licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) license." https://creativecommons.org/licenses/by/4.0/
- **What it is:** 1,067,371 invoice lines of a UK online gift-ware retailer, 1 December 2009 to 9 December 2011.
- **Changes we make** (CC BY asks that changes be stated): the two sheets overlap on 1-9 December 2010 (22,523 identical rows), so the first is cut at 1 December 2010; cancellations (invoice starting with C), lines with zero or negative quantity or price, and non-product codes are dropped (1,014,945 lines remain); four fields are derived (`scripts/prepare-online-retail.sql` has the exact rules): `region` (United Kingdom, Europe, Rest of world), `customer_type` (Registered when a customer id is present, else Guest), `product_group` (keywords in the description, e.g. CHRISTMAS → Christmas, BAG → Bags) and `price_band` (unit price under 1, 1 to 3, 3 to 10, 10 and over). For a planted case, a real four-week window is copied 28 days forward (weekdays kept), each invoice in the copy is dropped or doubled with probability 1%, and the planted change scales line quantities in one slice. The tables a case ships are daily sums of these lines. Two cases use the data without a plant: `trap-01` (December 2011 ends on the 9th) and `refuse-03` (a product first sold in June 2011).

### Generated data — 57 cases

A seeded generator (`lib/shop.mjs`, `lib/series.mjs`) makes a drinks wholesaler's daily sales by region, channel and category, and weekly or daily series with a known level, trend, season, noise, promotions and level shifts. Every value follows from the case id and the variant name (`v1` for the published set). Released under the repository's Apache-2.0 licence with the code that makes it.

## Considered, not used yet

### Iowa liquor sales

- **Source:** Iowa Department of Revenue, Alcohol & Tax Operations Division, "Iowa Liquor Sales, January 2012 - Current", Iowa Data Hub dataset 1051. https://data.iowa.gov/catalog/dataset/1051 (data.gov: https://catalog.data.gov/dataset/iowa-liquor-sales-january-2012-current)
- **Licence:** the dataset page lists "Public License Type: CC BY" (CC BY 4.0).
- **Why not yet:** it is the best open source of long real weekly retail series (35.5 million invoice lines, 2012 to 2026), which the forecast part needs. On 2 December 2026 the State's bulk export (`https://idh-be.iowa.gov/api/v1/datasets/1051/rows.csv`) returned an empty zip file, from the origin as well as the cache, and the site offers no filtered download. `scripts/download.sh --iowa` tries it and stops with a clear message. Iowa cases (real weekly category series with a 13-week holdout) are the first planned addition.

### Squeeze and RiskLoc (outside checks)

- **Squeeze** root-cause sets (Li et al., ISSRE 2019): Zenodo record 8153367, https://zenodo.org/records/8153367, licence CC BY 4.0; code https://github.com/NetManAIOps/Squeeze (MIT).
- **RiskLoc** generator and sets (Kalander, 2022): https://github.com/shaido987/riskloc (MIT).
- **Why not yet:** both test "which combination of field values explains the change" on abstract fields, scored by F1 against an injected answer. A loader that turns one of their cases into this benchmark's question and result shape is planned as an outside check; it is not written.

## Not allowed

Kept out on purpose, because their terms do not allow a company to publish a benchmark on them: Olist; any Kaggle competition data (M5, Favorita, Rossmann, Walmart); data from the Snowflake Marketplace; and the TPC name or TPC data in derived work.
