FROM ghcr.io/iuliandita/digarr:2.8.2@sha256:4b458f9c70db942a9fbcb0e1822a0ffbe65b8052b656242a07afe2f505fc54a1

# Home Assistant owns /data as root; run.sh prepares it and starts Digarr as bun.
USER root
COPY run.sh /run.sh
RUN chmod 755 /run.sh

ENV DB_PATH=/data/db \
    DIGARR_BACKUP_DIR=/data/backups \
    DIGARR_ALLOW_INSECURE_COOKIES=true

CMD ["/run.sh"]
