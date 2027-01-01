<!-- Source of the Docker Hub page. scripts/sync-dockerhub.ts replaces the readme markers with README.md content. -->
<p align="center">
  <img src="logo.png" alt="Digarr" width="120" />
</p>

<h1 align="center">Digarr</h1>

<!-- readme-intro -->

Source, docs, and issues: [github.com/iuliandita/digarr](https://github.com/iuliandita/digarr)

![Dashboard](screenshots/dashboard-dark.png)

[More screenshots](SCREENSHOTS.md)

<!-- readme: Works with the apps you already use -->

<!-- readme: What you can do -->

<!-- readme: Quick start -->

## Tags

| Tag | Contents |
|-----|----------|
| `latest` | Newest release. Only the newest release receives security fixes. |
| `{{minor}}`, `{{version}}` | A release line, or one pinned release |
| `stable` | A release that has been live for at least seven days without a follow-up patch |
| `debian`, `{{version}}-debian`, `stable-debian` | Debian/glibc variant; Alpine is the default |

Images are multi-arch (amd64, arm64), cosign-signed, and ship SBOMs. Nightly builds of the development branch are published to `ghcr.io/iuliandita/digarr:nightly` only.

<!-- readme: Deployment -->

<!-- readme: Documentation -->

## License

MIT. Made by [Iulian Dita](https://iuliandita.com).
