-- UCI Online Retail II (CC BY 4.0) as one clean table of sale lines, with four derived
-- business fields. download.sh fills in the two paths. The rules below are the whole
-- derivation; the benchmark states them wherever a case uses a derived field.
--
-- Rows kept: invoices that are not cancellations (invoice not starting with C), positive
-- quantity and price, and product stock codes (five digits first; postage, fees and
-- manual adjustments dropped). The two sheets overlap on 1-9 December 2010 (22,523
-- identical rows), so the first sheet is cut at 1 December 2010.
INSTALL excel;
LOAD excel;
SET threads = 1;
SET preserve_insertion_order = true;

CREATE MACRO xl_day(serial) AS DATE '1899-12-30' + CAST(floor(CAST(serial AS DOUBLE)) AS INTEGER);

CREATE TABLE raw AS
SELECT 1 AS sheet, row_number() OVER () AS line, * FROM read_xlsx('__RETAIL_XLSX__', sheet = 'Year 2009-2010', all_varchar = true)
UNION ALL
SELECT 2 AS sheet, row_number() OVER () AS line, * FROM read_xlsx('__RETAIL_XLSX__', sheet = 'Year 2010-2011', all_varchar = true);

CREATE TABLE lines AS
SELECT
  sheet, line,
  trim(Invoice) AS invoice,
  xl_day(InvoiceDate) AS invoice_date,
  trim(StockCode) AS stock_code,
  trim(coalesce(Description, '')) AS description,
  CAST(CAST(Quantity AS DOUBLE) AS INTEGER) AS quantity,
  CAST(round(CAST(Price AS DOUBLE), 2) AS DECIMAL(18, 2)) AS price,
  nullif(trim(coalesce("Customer ID", '')), '') AS customer_id,
  trim(Country) AS country
FROM raw
WHERE NOT (sheet = 1 AND xl_day(InvoiceDate) >= DATE '2010-12-01');

COPY (
  SELECT
    invoice,
    invoice_date,
    stock_code,
    description,
    quantity,
    price,
    CAST(quantity * price AS DECIMAL(18, 2)) AS revenue,
    country,
    CASE
      WHEN country = 'United Kingdom' THEN 'United Kingdom'
      WHEN country IN ('Austria', 'Belgium', 'Channel Islands', 'Cyprus', 'Czech Republic', 'Denmark', 'EIRE',
                       'European Community', 'Finland', 'France', 'Germany', 'Greece', 'Iceland', 'Italy',
                       'Lithuania', 'Malta', 'Netherlands', 'Norway', 'Poland', 'Portugal', 'Spain',
                       'Sweden', 'Switzerland') THEN 'Europe'
      ELSE 'Rest of world'
    END AS region,
    CASE WHEN customer_id IS NULL THEN 'Guest' ELSE 'Registered' END AS customer_type,
    CASE
      WHEN regexp_matches(upper(description), 'CHRISTMAS|XMAS|ADVENT|SANTA|REINDEER') THEN 'Christmas'
      WHEN regexp_matches(upper(description), '\bBAGS?\b|LUNCH BOX|PURSE') THEN 'Bags'
      WHEN regexp_matches(upper(description), 'CANDLE|LIGHT|LANTERN|T-LIGHT|HOLDER') THEN 'Lights and candles'
      WHEN regexp_matches(upper(description), 'MUG|\bCUPS?\b|PLATE|BOWL|TEA|SPOON|\bJAR\b|BOTTLE|CAKE|BAKING|NAPKIN|KITCHEN') THEN 'Kitchen'
      WHEN regexp_matches(upper(description), '\bCARDS?\b|WRAP|PAPER|NOTEBOOK|\bPENS?\b|PENCIL|STICKER|TAPE|ENVELOPE') THEN 'Paper and cards'
      WHEN regexp_matches(upper(description), 'HEART|\bSIGN\b|DECORATION|ORNAMENT|FRAME|CLOCK|MIRROR|CUSHION|DOORMAT|GARLAND|BUNTING') THEN 'Home decor'
      ELSE 'Other'
    END AS product_group,
    CASE
      WHEN price < 1 THEN 'Under 1'
      WHEN price < 3 THEN '1 to 3'
      WHEN price < 10 THEN '3 to 10'
      ELSE '10 and over'
    END AS price_band
  FROM lines
  WHERE NOT starts_with(invoice, 'C')
    AND quantity > 0
    AND price > 0
    AND regexp_matches(stock_code, '^[0-9]{5}')
  ORDER BY sheet, line
) TO '__RETAIL_OUT__' (HEADER, DELIMITER ',');
