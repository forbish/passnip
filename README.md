# Passnip

A browser-based password, PIN, token, hex, and UUID generator. Values stay hidden until revealed.

![Passnip](docs/screenshot.webp)

```sh
docker run -d --name passnip --read-only --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:8080:8080 ghcr.io/forbish/passnip
```

[Development and releases](DEVELOPERS.md)
