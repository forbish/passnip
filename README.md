# Passnip

Passwords generated securely in your browser, hidden by default, and ready to copy.

Choose the length and characters your service accepts, or generate a PIN, hex string, or UUID. Copy the result into your password manager, or reveal it when you need to inspect it.

Generation uses the Web Crypto API with unbiased character selection. Passnip has no runtime dependencies, analytics, or server-side password processing.

![Passnip with a hidden password and generator settings](docs/screenshot.webp)

## Run the container

```sh
docker run --rm --pull=always --read-only --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:8080:8080 ghcr.io/forbish/passnip:latest
```

Open [localhost:8080](http://localhost:8080). For remote access, serve it behind an HTTPS-terminating proxy. The container runs as a non-root user.

`latest` follows verified updates to `main`. Use a numbered tag, such as `:1.0.0`, to stay on a specific release. Images are currently built for Linux/amd64.

## Settings and privacy

Enable **Save settings** to keep preferences in this browser, including an optional custom character set. Generated values stay in memory and are displayed only when you reveal them. Copying places the value on your system clipboard.

The app is also a static site: serve `dist/` over localhost or HTTPS for clipboard access.

See [DEVELOPERS.md](DEVELOPERS.md) for local development, dependency updates, and releases.
