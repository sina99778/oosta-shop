# Search Console daily Performance refresh

## Production activation on 14 December 2026

The following supersedes the initial rollout notes below. Restricted access failed because Google could not resolve the new service account. With explicit approval the account became a verified owner for https://oostaai.store/ only. Keep both Nginx ownership responses. The service uses webmasters.readonly for daily reads, but the account has owner authority. Its private key stays on the VPS (root 0600). Rotate the uploaded certificate before 14 December 2027. Revoking a key alone does not remove ownership. For full removal also remove the service verification response and revoke that owner in Search Console, keeping the original owner.

Nginx configuration validated, both HTTPS files matched, both owners were visible. After registration the account listed exactly one property. The production systemd service succeeded. An independent API fetch matched every day, query and page returned by getSeoOverview. The 28 days ending 12 December included 54 clicks and 570 impressions, 42 queries and 102 pages. Coverage stayed at 11 December. Browser access redirected to admin login.

## Initial rollout

The VPS runs deploy/ops/oosta-gsc.timer daily at 07:15 UTC with persistent catch-up. The path unit triggers on credential changes. Both are enabled. The service skips runs until a key exists. No Google account was provisioned during deployment.

## Connect once

1. Enable the Google Search Console API in a Google Cloud project. Create a dedicated service account without project roles. Add its client email to the exact URL-prefix property https://oostaai.store/ with Restricted access for Performance. Keep its JSON key outside the repo.
2. On the authorized Windows workstation run the following from PowerShell with the actual private file path. SSH carries the file on standard input. The server verifies Google access before installing or rotating the key in /opt/oostaAI/shared/gsc.json with mode 0600. No browser cookie or credential enters the storefront.

```powershell
python -c "import subprocess,sys; subprocess.run(['ssh','oosta','python3 -IB /opt/oostaAI/shared/gsc-worker/gsc_sync.py --install-account'],stdin=open(sys.argv[1],'rb'),check=True)" "C:\private\gsc.json"
ssh oosta 'systemctl list-timers oosta-gsc.timer; journalctl -u oosta-gsc.service -n 10 --no-pager'
```

3. Confirm a Performance date in the journal after the first refresh. Retry with systemctl start oosta-gsc.service. For rollback stop both timer and path unit and revoke the key in Cloud IAM.

## Boundaries and verification

- The worker uses system Python 3.12, cryptography and tzdata. For redeploy install scripts/gsc_sync.py in /opt/oostaAI/shared/gsc-worker and the three units under /etc/systemd/system, reload systemd and enable both timer and path. Requires the existing overview.json baseline. The API reads the private read-only mount per admin request. No role, DTO, database, order or payment changes.
- Only finalized Web data for 28 days ending at the last available Pacific date. Up to 1000 queries and 1000 pages. Empty dimensions, malformed data, regressions in dates and upstream failures retain the previous file. Logs contain counts, dates or failure type and HTTP status. Check the journal for failed runs. No external alerting configured.
- Coverage and issue examples remain dated snapshots. The Search Console API does not expose the site-wide Page Indexing report. For a separate refresh use scripts/search-report.py with matching official English exports, then pipe its UTF-8 JSON to the worker with --import. Once credentials exist this mode updates only coverage and issues.
- Seven synthetic tests passed locally and on the VPS including signature, restricted scope, HTTP denial, account rotation, stale data and disk failure. npm run verify including isolated tests, affected API and web ESLint, npm run build and both npm audits passed with zero reported advisories. The local build included unrelated uncommitted storefront work which was excluded from release.
- systemd-analyze verify passed. Confirmed skip without credential, enabled timer/path, identical six-export round trip, 0640 root group 1000, production overview reader 27 days / 42 queries / 102 pages / 177 examples, guest HTTP 401 private no-store. No live OAuth exchange or future timed run verified yet.
