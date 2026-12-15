# AI Playwright Test Agent in a container.
#
# Based on the official Playwright image, whose version matches the playwright
# npm dependency (1.66.0) so the bundled browsers are the ones the library
# expects. The image ships Node.js, all three browsers and their system
# dependencies; nothing is downloaded at run time.
#
#   docker build -t qa-agent .
#   docker run --rm --ipc=host -v "$PWD/tests:/work/tests" -v "$PWD/reports:/work/reports" \
#     qa-agent run tests --no-ai
FROM mcr.microsoft.com/playwright:v1.66.0-noble

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NO_COLOR=1

WORKDIR /opt/qa-agent
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY bin ./bin
COPY src ./src
COPY examples ./examples
RUN ln -s /opt/qa-agent/bin/qa-agent.js /usr/local/bin/qa-agent && chmod +x bin/qa-agent.js

# Suites and reports are mounted here; relative paths in commands resolve from it.
WORKDIR /work
ENTRYPOINT ["qa-agent"]
CMD ["--help"]
