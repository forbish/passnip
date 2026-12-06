FROM --platform=$BUILDPLATFORM golang:1.27.4-alpine3.24@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS build

WORKDIR /src
COPY docker/ ./
RUN test -z "$(gofmt -l .)" && go test ./...

ARG TARGETOS
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" \
    go build -trimpath -ldflags="-s -w" -o /out/pwgen .

COPY dist/ /assets/
RUN chmod -R a=rX /assets

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5

ARG VERSION=dev
ARG REVISION=unknown
ARG SOURCE_URL=https://github.com/forbish/passnip
LABEL org.opencontainers.image.title="Passnip" \
      org.opencontainers.image.description="A browser-based password and random secret generator, hidden by default." \
      org.opencontainers.image.url="https://passnip.forb.sh" \
      org.opencontainers.image.documentation="https://github.com/forbish/passnip#readme" \
      org.opencontainers.image.source="${SOURCE_URL}" \
      org.opencontainers.image.authors="https://github.com/forbish" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

WORKDIR /app
COPY LICENSE ./LICENSE
COPY --from=build /out/pwgen ./pwgen
COPY --from=build /assets/ ./dist/
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD ["/app/pwgen", "healthcheck"]
ENTRYPOINT ["/app/pwgen"]
