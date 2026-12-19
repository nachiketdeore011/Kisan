# Tasks 30–34: CMS, Analytics, AI Assistant, Recommendations/Forecasting & Multilingual Support

## Task 30 — Content Management System (`apps/api/src/modules/content/`, `/admin/content`)
- Models: `ContentPage`, `ContentBlock`, `ContentRevision`, `ContentApprovalHistory`, `Announcement`, `MediaAsset`.
- Legal/policy pages require `MAIN_ADMIN` approval before publication.
- Media uploads verify actual image magic bytes (`JPEG`, `PNG`, `WebP`, max 5 MB, SHA-256 checksum) and block deletion while referenced by published blocks.
- Public APIs return published content only with approved translation fallback.

## Task 31 — Business Analytics (`apps/api/src/modules/analytics/`, `/admin/analytics`)
- `Asia/Kolkata` boundaries (`today`, `yesterday`, `7d`, `30d`, `90d`, `this_month`, `fy` April 1–March 31 IST, custom range).
- Excludes pending/failed/cancelled orders from confirmed sales; computes `netSalesPaise = max(0, confirmedSalesPaise - processedRefundsPaise)`.
- Permission-gated CSV export (`analytics.export`) without customer PII.

## Task 32 — AI Shopping Assistant (`apps/api/src/modules/ai-assistant/`, `AiAssistantWidget`)
- **Feature-flagged OFF by default** (`AiFeatureConfig.featureKey='shopping_assistant'` or `AI_SHOPPING_ASSISTANT_ENABLED=true`).
- Grounded retrieval exclusively over published catalogue products, active approved promotions, and the authenticated customer's own orders.
- Prompt injection defense, medical/cure claim refusal, and explicit safeguard against labelling pink salt as organic.

## Task 33 — Recommendations & Demand Forecasting (`apps/api/src/modules/recommendations/`, `/admin/forecasting`)
- Recommendations: featured, category-affinity, co-purchase (`ORDER_ITEM` over confirmed orders), recently viewed; excludes unpublished products and private B2B pricing.
- Advisory demand forecasting: 14-day Weighted Moving Average baseline excluding cancelled/failed orders, computing `MAE`, `RMSE`, and zero-safe `WAPE`, with `LOW_DATA`/`MODERATE`/`SUFFICIENT` flags. Never modifies stock or creates purchase orders automatically.

## Task 34 — Multilingual Support (`apps/api/src/modules/localization/`, `apps/web/src/lib/i18n.tsx`, `/admin/localization`)
- Locales: English (`en`, default), Marathi (`mr`), Hindi (`hi`).
- Deterministic fallback: `requested locale -> default (en) -> verified source record`.
- Persistent selector in global header with locale-aware INR formatting (`Intl.NumberFormat`).
- Translation tables (`ProductTranslation`, `CategoryTranslation`, `ContentPageTranslation`) keep original verified source content untouched and require `localization.approve`.
