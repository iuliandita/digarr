FROM ghcr.io/iuliandita/digarr:2.8.0@sha256:78285ff7790980c844356a4256beb05aa7621c4aa325b481fac8ad18e0a66ec7

# Home Assistant owns /data as root; run.sh prepares it and starts Digarr as bun.
USER root
COPY run.sh /run.sh
RUN chmod 755 /run.sh

ENV DB_PATH=/data/db \
    DIGARR_BACKUP_DIR=/data/backups \
    DIGARR_ALLOW_INSECURE_COOKIES=true

CMD ["/run.sh"]
