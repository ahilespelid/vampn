FROM debian:bookworm
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends ca-certificates curl git build-essential autoconf libxml2-dev libssl-dev zlib1g-dev libbz2-dev cpio file python3 >/dev/null
RUN git clone -q --depth 1 https://github.com/hogliux/bomutils /bom && make -C /bom >/dev/null 2>&1 && make -C /bom install >/dev/null
RUN git clone -q --depth 1 https://github.com/mackyle/xar /xar && cd /xar/xar && sed -i 's/OpenSSL_add_all_ciphers/OPENSSL_init_crypto/' configure.ac && ./autogen.sh --noconfigure >/dev/null 2>&1 && ./configure >/dev/null && make >/dev/null 2>&1 && make install >/dev/null && ldconfig
RUN cd /tmp && B=https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0 && F=apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz && curl -fsSLO $B/$F && curl -fsSLO $B/$F.sha256 && echo "$(cut -c1-64 $F.sha256)  $F" | sha256sum -c && tar xzf $F --strip-components=1 -C /usr/local/bin --wildcards '*/rcodesign'
