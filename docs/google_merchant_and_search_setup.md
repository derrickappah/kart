# Google Search & Google Shopping Setup Guide for KART

This guide explains how to get your marketplace listings and their prices appearing on **Google Search** (Rich Results with price tags) and the **Google Shopping tab** (Google Merchant Center Free Listings).

---

## 1. How It Works

1. **Google Search (Organic Results with Prices)**:
   - When users search on Google for items sold on KART, Google uses the enhanced **Schema.org Product & Merchant Listings** JSON-LD structured data on each product page (`/marketplace/[id]`).
   - The price in Ghanaian Cedi (`GHS`), availability (`InStock`), campus handover policy, and image will display directly as a rich search snippet with a price badge.
   - All active items are included in your dynamic sitemap at `https://www.kart.cx/sitemap.xml`.

2. **Google Shopping (Free Merchant Listings)**:
   - A live Google Merchant Center RSS 2.0 XML feed is automatically generated at:
     ```
     https://www.kart.cx/api/feed/google.xml
     ```
   - This endpoint stays synchronized with your Supabase database, updating whenever products are added, edited, or marked sold.
   - Sets `<g:identifier_exists>no</g:identifier_exists>` so Google does not reject second-hand/student items that do not have barcode UPC/GTIN numbers.

---

## 2. Setting Up Google Search Console

1. Go to [Google Search Console](https://search.google.com/search-console).
2. Add your property (e.g., `https://www.kart.cx` or domain `kart.cx`).
3. Choose **HTML tag** verification method:
   - Copy the string inside `content="..."` (e.g., `AbCdEfGhIjKlMnOpQrStUvWxYz123456789`).
   - Add it to your `.env.local` or hosting provider environment variables (e.g. Vercel):
     ```env
     NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION=your_verification_code_here
     ```
   - Deploy or rebuild. Google will immediately verify ownership.
4. Submit your sitemap:
   - In Search Console, go to **Sitemaps** on the left menu.
   - Enter `sitemap.xml` and click **Submit**.
   - Google will now discover and index all active product URLs.

---

## 3. Setting Up Google Merchant Center (Google Shopping Tab)

1. Sign up / log in to [Google Merchant Center](https://merchants.google.com/).
2. Set up your store name as **KART** and website as `https://www.kart.cx`.
3. Verify and claim your website:
   - Because you already verified Google Search Console in Step 2, you can click "Verify with Google Search Console" for instant 1-click verification!
4. Go to **Products** > **Feeds** > click the **+** button to add a primary feed:
   - Target country: **Ghana** (and any other target countries).
   - Language: **English**.
   - Destination: check **Free listings** (and Shopping ads if running ads).
   - Setup method: Select **Scheduled fetch**.
   - Feed name: `KART Live Product Feed`.
   - File name: `google.xml`.
   - Fetch frequency: **Daily** (or Hourly).
   - File URL:
     ```
     https://www.kart.cx/api/feed/google.xml
     ```
5. Click **Create Feed** and then click **Fetch Now**.
6. Google Merchant Center will download your listings. Within 24-48 hours, Google reviews and displays the items in the Google Shopping tab with prices!

---

## 4. Testing & Validation

### Validate a Product Page Rich Snippet
- Open [Google Rich Results Test](https://search.google.com/test/rich-results).
- Paste any product URL (e.g., `https://www.kart.cx/marketplace/<product-id>`).
- It will validate the **Product** schema, displaying green checkmarks for:
  - Price & Currency (`GHS`)
  - Availability (`InStock`)
  - Condition (`UsedCondition` / `NewCondition`)
  - Return Policy & Shipping Details

### Validate the Google Merchant Feed
- Visit `https://www.kart.cx/api/feed/google.xml` in your browser.
- You should see well-formatted XML with all active products listed under `<g:item>` tags.
