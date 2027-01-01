FROM ghcr.io/iuliandita/digarr:2.8.1@sha256:bd6572282d42ce1e5ee1ee5c4aa4c68adf23e96e4b75898e91ed38f2e5fb4846

# Home Assistant owns /data as root; run.sh prepares it and starts Digarr as bun.
USER root
COPY run.sh /run.sh
RUN chmod 755 /run.sh

ENV DB_PATH=/data/db \
    DIGARR_BACKUP_DIR=/data/backups \
    DIGARR_ALLOW_INSECURE_COOKIES=true

CMD ["/run.sh"]
