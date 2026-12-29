FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY . .
RUN dotnet restore VMart.sln
RUN dotnet publish VMart.Api/VMart.Api.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
RUN addgroup --system vmart && adduser --system --ingroup vmart vmart \
    && mkdir -p /var/vmart/private_storage && chown -R vmart:vmart /var/vmart
COPY --from=build /app/publish .
USER vmart
VOLUME ["/var/vmart/private_storage"]
ENV ASPNETCORE_HTTP_PORTS=""
ENV ASPNETCORE_URLS=http://+:8080
ENV Storage__PrivateRoot=/var/vmart/private_storage
EXPOSE 8080
ENTRYPOINT ["sh", "-c", "ASPNETCORE_HTTP_PORTS='' ASPNETCORE_URLS=http://+:${PORT:-8080} exec dotnet VMart.Api.dll"]
