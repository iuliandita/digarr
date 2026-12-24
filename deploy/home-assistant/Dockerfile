FROM ghcr.io/iuliandita/digarr:2.7.0@sha256:d094ba1263deb7b04a002026fda9d786a89f8be84c1bbcd0c9235ab591770840

# Home Assistant owns /data as root; run.sh prepares it and starts Digarr as bun.
USER root
COPY run.sh /run.sh
RUN chmod 755 /run.sh

ENV DB_PATH=/data/db \
    DIGARR_BACKUP_DIR=/data/backups \
    DIGARR_ALLOW_INSECURE_COOKIES=true

CMD ["/run.sh"]
