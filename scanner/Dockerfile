FROM node:20-alpine

RUN apk add --no-cache nmap tshark bash

WORKDIR /app
COPY package.json ./
COPY server.js ./

ENV PORT=7744
EXPOSE 7744

# Run as non-root where possible. Packet capture may require additional capabilities.
USER node

CMD ["node", "server.js"]
