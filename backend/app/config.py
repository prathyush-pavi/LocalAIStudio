from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    comfyui_url: str = "http://127.0.0.1:8188"
    app_host: str = "127.0.0.1"
    app_port: int = 8000

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

settings = Settings()
