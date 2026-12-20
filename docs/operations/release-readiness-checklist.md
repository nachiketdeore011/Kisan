# Release Readiness Checklist

## Implemented repository readiness

- [ ] Frozen dependencies install successfully in the release environment.
- [ ] Environment validation passes.
- [ ] Prisma generation and schema validation pass.
- [ ] Migrations apply to a fresh test database.
- [ ] Unit, integration and E2E tests pass.
- [ ] Frontend and API builds pass.
- [ ] Backup and restore rehearsal passes.
- [ ] CI executes successfully on the latest commit.
- [ ] PostgreSQL, Redis and MinIO service health pass in GitHub Actions.
- [ ] API E2E suite passes in GitHub Actions.
- [ ] Worker unit tests pass with Redis available.
- [ ] Playwright Chromium E2E suite passes.
- [ ] Automated axe accessibility scan passes; manual WCAG review remains required.
- [ ] Windows frozen install passes outside OneDrive or the manual procedure is documented. Manual procedure is documented; this environment could not complete it due file-sharing contention.

## External release blockers

- [ ] Final brand name, domain and brand assets supplied.
- [ ] Production CORS and HTTPS configuration supplied.
- [ ] Razorpay or Cashfree production/sandbox credentials supplied.
- [ ] Actual gateway sandbox transaction and webhook verification completed.
- [ ] Email, SMS and WhatsApp providers supplied or explicitly disabled.
- [ ] Company legal details, GSTIN and verified business addresses supplied.
- [ ] Chartered Accountant has approved HSN classifications and GST treatment.
- [ ] Privacy, terms and refund/return policies approved.
- [ ] English, Marathi and Hindi content reviewed.
