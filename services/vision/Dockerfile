# Rust vision service — rustls (bundled roots), so no OpenSSL needed at runtime.
FROM rust:1-slim-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /src/target/release/ecocycle-vision /vision
ENV PORT=8090
EXPOSE 8090
USER nonroot:nonroot
ENTRYPOINT ["/vision"]
