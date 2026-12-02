#!/bin/sh
# SeaweedFS (S3-compatible) with two keys: the platform (read/write) and the backup service (read only).
set -eu
cat > /tmp/s3.json <<JSON
{
  "identities": [
    { "name": "platform", "credentials": [{ "accessKey": "${S3_ACCESS_KEY}", "secretKey": "${S3_SECRET_KEY}" }],
      "actions": ["Read", "Write", "List", "Tagging", "Admin"] },
    { "name": "backup", "credentials": [{ "accessKey": "${BACKUP_S3_READ_KEY}", "secretKey": "${BACKUP_S3_READ_SECRET}" }],
      "actions": ["Read", "List"] }
  ]
}
JSON
exec weed server -dir=/data -ip.bind=0.0.0.0 -master.volumeSizeLimitMB=1024 -volume.max=0 \
  -s3 -s3.port=8333 -s3.config=/tmp/s3.json
