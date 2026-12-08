use tauri::State;

use crate::container::AppContainer;
use crate::error::AppResult;
use crate::models::{ProxyRequest, ProxyResponse};

#[tauri::command]
pub async fn admin_api_request(
    request: ProxyRequest,
    container: State<'_, AppContainer>,
) -> AppResult<ProxyResponse> {
    container.admin_gateway.execute(request).await
}
