FROM golang:1.23-alpine

# Precompile common standard-library packages from trusted sources.
ENV CGO_ENABLED=0
RUN GOCACHE=/opt/rotsac-go-cache go build bufio bytes encoding/json fmt io math os sort strconv strings \
    && chmod -R a+rX /opt/rotsac-go-cache
