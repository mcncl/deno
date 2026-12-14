# Copyright 2018-2026 the Deno authors. MIT license.
FROM ubuntu:24.04

SHELL ["/bin/bash", "-eo", "pipefail", "-c"]
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    bash build-essential ca-certificates cmake curl git libdigest-sha-perl libglib2.0-dev \
    libssl-dev pkg-config protobuf-compiler python-is-python3 sudo unzip xz-utils zip \
    && curl -fsSL https://apt.llvm.org/llvm-snapshot.gpg.key -o /etc/apt/keyrings/llvm.asc \
    && echo 'deb [signed-by=/etc/apt/keyrings/llvm.asc] https://apt.llvm.org/noble/ llvm-toolchain-noble-22 main' > /etc/apt/sources.list.d/llvm.list \
    && apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    clang-22 lld-22 clang-tools-22 clang-format-22 clang-tidy-22 \
    && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.xz -o /tmp/node.tar.xz \
    && echo 'd97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2  /tmp/node.tar.xz' | sha256sum -c - \
    && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 \
    && curl -fsSL https://github.com/denoland/deno/releases/download/v2.9.9/deno-x86_64-unknown-linux-gnu.zip -o /tmp/deno.zip \
    && echo '96d071a7efe3104f3aab665ea4cfd7be8268a9b0e1ecdb4648b0108da91dd909  /tmp/deno.zip' | sha256sum -c - \
    && unzip /tmp/deno.zip -d /usr/local/bin && rm /tmp/node.tar.xz /tmp/deno.zip

RUN curl -fsSL https://github.com/denoland/deno_sysroot_build/releases/download/sysroot-20250207/sysroot-x86_64.tar.xz -o /tmp/sysroot.tar.xz \
    && echo '64513b04d8a38da6f47c0a9c4cb47b2ce7bcb735250b10eb10751aec6afe46ee  /tmp/sysroot.tar.xz' | sha256sum -c - \
    && tar -xJf /tmp/sysroot.tar.xz -C / && rm /tmp/sysroot.tar.xz

ENV PATH="/root/.cargo/bin:${PATH}"
COPY rust-toolchain.toml /opt/deno-build/
RUN curl -fsSL https://static.rust-lang.org/rustup/archive/1.28.2/x86_64-unknown-linux-gnu/rustup-init -o /tmp/rustup-init \
    && echo '20a06e644b0d9bd2fbdbfd52d42540bdde820ea7df86e92e533c073da0cdd43c  /tmp/rustup-init' | sha256sum -c - \
    && chmod +x /tmp/rustup-init && /tmp/rustup-init -y --profile minimal --default-toolchain none \
    && rm /tmp/rustup-init && cd /opt/deno-build && rustc --version

ENV LIBCLANG_PATH=/usr/lib/llvm-22/lib
ENV PATH="/usr/lib/llvm-22/bin:${PATH}"
