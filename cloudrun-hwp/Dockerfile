# HWP/HWPX -> PDF 변환 서버(Cloud Run). 웹 읽기 서버(fetch_page pdf_pages)가 한글 첨부의 쪽 그림을 만들 때 부른다.
FROM debian:trixie-slim

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 HOME=/tmp \
    LO_PROFILE=/opt/lo-profile H2O_VERSION=0.9.0
ARG H2O_SHA256=3d7e14753931e3d775e6b6bb2346dcf6c79386cf7eaf6360d12825cb58514708

RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui libreoffice-java-common default-jre-headless \
      fonts-noto-cjk fonts-nanum fonts-dejavu-core fontconfig \
      python3 procps curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# H2Orestart(한글 문서를 여는 LibreOffice 확장, GPL-3.0) — 판을 고정하고 내려받은 파일을 해시로 확인한다
RUN curl -fsSL -o /tmp/H2Orestart.oxt \
      https://github.com/ebandal/H2Orestart/releases/download/v${H2O_VERSION}/H2Orestart.oxt \
 && echo "${H2O_SHA256}  /tmp/H2Orestart.oxt" | sha256sum -c - \
 && unopkg add --shared /tmp/H2Orestart.oxt \
 && rm -f /tmp/H2Orestart.oxt

COPY fonts-ko.conf /etc/fonts/conf.d/64-hwp-ko.conf
RUN fc-cache -f

WORKDIR /app
COPY server.py warmup.hwpx ./

# LibreOffice 사용자 설정을 이미지에 미리 만들어 첫 변환을 빠르게 한다(한글 확장까지 한 번 불러 둠)
RUN soffice -env:UserInstallation=file://${LO_PROFILE} --headless --norestore \
      --convert-to pdf --outdir /tmp /app/warmup.hwpx \
 && test -s /tmp/warmup.pdf && rm -f /tmp/warmup.pdf

EXPOSE 8080
CMD ["python3", "/app/server.py"]
