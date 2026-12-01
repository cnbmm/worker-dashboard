FROM node:22-bookworm-slim
RUN npm config set registry https://registry.npmmirror.com && node -v && npm -v
