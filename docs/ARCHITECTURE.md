# Kiến trúc DisNote Document Library

Bộ tài liệu này mô tả mã nguồn được kiểm tra ngày 20/11/2026. Các phiên bản trong manifest là phiên bản của checkout, không phải xác nhận đã phát hành lên registry.

**Lộ trình cho dev mới:** đọc mục 5 để hiểu JSON, mục 13–16 để hiểu dữ liệu nằm ở đâu và thay đổi ra sao, sau đó làm bài thực hành trong hướng dẫn nền tảng. Khi custom, bắt đầu từ ví dụ `consumer.notice` trong TypeScript; Flutter và Go dùng lại cùng hợp đồng dữ liệu đó.

## 1. Đọc tài liệu nào?

| Tài liệu | Nội dung |
|---|---|
| [Kiến trúc](ARCHITECTURE.md) | Mô hình dữ liệu, module, luồng xử lý, bảo mật và mở rộng |
| [TypeScript](TYPESCRIPT.md) | React, React Native, backend Node.js/NestJS, spreadsheet và phát hành npm |
| [Backend Go](GO_BACKEND.md) | SDK Go, Gin, Uber Fx, revision, database và hợp đồng HTTP |
| [Frontend Flutter](FLUTTER.md) | Dart model, reader, iframe/WebView editor, NestJS client và pub.dev |

Đây là bốn tài liệu chính trong `docs/`. README, changelog và giấy phép nằm ở từng package phục vụ việc đóng gói/phát hành.

## 2. Mục tiêu và ranh giới

DisNote sở hữu định dạng tài liệu bền vững, validation, migration và các hợp đồng tích hợp. BlockNote là adapter chỉnh sửa web; dữ liệu nội bộ của editor không phải định dạng lưu trữ công khai.

| Thành phần | Vai trò | Không tự đảm nhận |
|---|---|---|
| `@disnote/core` | Document model, registry, builders, validation và các subpath chuyên biệt | Đăng nhập, vận hành API và database của sản phẩm |
| `@disnote/react` | Editor/view facade cho React, runtime dependencies và CSS | Tự lưu dữ liệu hoặc quyết định quyền truy cập |
| `@disnote/sheets` | Engine workbook độc lập, React grid tùy chọn, công thức, XLSX, persistence và HTTP ports | Authentication/tenant policy/deployment của host; toàn bộ tính năng Excel |
| `sdks/flutter` | Dart model, renderer, editor bridge, Nest client và session | Editor Dart thuần tương đương BlockNote |
| `../DisNote-Go-SDK` | Model, validation, canonical checksum, revision, Gin/Fx và storage | Toàn bộ tính năng của nền tảng TypeScript |

Ứng dụng Flutter có thể tiếp tục dùng NestJS. Việc có Go SDK không bắt buộc thay backend.

## 3. Sơ đồ phụ thuộc

```mermaid
flowchart TD
  Model["Document contract v1"] --> TS["TypeScript core"]
  Model --> Dart["Dart SDK"]
  Model --> Go["Go SDK"]
  TS --> Web["React editor và renderer"]
  TS --> Node["Node.js services và ports"]
  TS --> RN["React Native projection"]
  Dart --> Reader["Flutter reader"]
  Dart --> Bridge["Iframe hoặc WebView"]
  Bridge --> Web
  Go --> Service["Revision service"]
  Service --> Store["Repository interface"]
  Store --> Mongo["MongoDB adapter"]
  Store --> Postgres["PostgreSQL adapter"]
```

Core model không import React hay BlockNote. Adapter UI, database và transport nằm ngoài core. Composition root của ứng dụng cung cấp dependency theo interface.

## 4. Cấu trúc nguồn

| Đường dẫn | Nội dung |
|---|---|
| `packages/disnote/src/core` | Model, registry, validation, security, migration, serialization và transforms |
| `packages/disnote/src/presets` | Preset article, legal, workspace |
| `packages/disnote/src/editor` | Canonical/editor adapter và React facade |
| `packages/disnote/src/react` | `DocumentEditor`, `DocumentView`, `DocumentPage` |
| `packages/disnote/src/renderer-*` | React, HTML và native renderer |
| `packages/disnote/src/storage`, `persistence` | Revision contracts, repositories, browser/Mongo/PostgreSQL adapters |
| `packages/disnote/src/database`, `workspace` | Record database, cây trang và các control React |
| `packages/disnote/src/comments`, `assets`, `search-ai` | Ports và nghiệp vụ theo capability |
| `packages/disnote/src/collaboration`, `offline`, `mobile` | Đồng bộ, hàng đợi offline và bridge |
| `packages/disnote/src/import-export` | Markdown, HTML, bundle, Notion và DOCX |
| `packages/react` | Package tích hợp React tiện dụng |
| `packages/sheets` | Spreadsheet engine độc lập |
| `contracts/go/v1` | Fixture hợp đồng dùng chung giữa các runtime |
| `scripts/export-runtime-contracts.mjs` | Xuất fixture sang Flutter và Go |
| `sdks/flutter/lib` | API Dart công khai và implementation Flutter |
| `examples` | Ví dụ React, Next.js, Nest legal service, collaboration server |
| `../DisNote-Go-SDK` | Repository Go riêng, không phải npm workspace |

Danh sách import hợp lệ phải đối chiếu với `exports` của từng `package.json`. Tên thư mục implementation không luôn trùng với import công khai: ví dụ `renderer-native` được import bằng `@disnote/core/renderer/native`.

## 5. Document contract

```json
{
  "format": "disnote-document",
  "schemaVersion": 1,
  "id": "doc_example",
  "metadata": {
    "title": "Ví dụ",
    "locale": "vi",
    "createdAt": "2026-11-20T00:00:00.000Z",
    "updatedAt": "2026-11-20T00:00:00.000Z"
  },
  "blocks": [{
    "id": "block_example",
    "type": "paragraph",
    "version": 1,
    "props": {},
    "content": [{ "type": "text", "text": "Nội dung" }]
  }]
}
```

Mỗi block có ID, type, version, JSON props, inline content tùy chọn và children tùy chọn. Inline gồm text, link, mention và reference. Text marks gồm bold, italic, underline, strike, code, textColor và backgroundColor. Superscript/subscript và các cấu trúc nâng cao phải đi qua hợp đồng thực tế của block/editor; không tự thêm mark chưa được validator hỗ trợ.

Ba phiên bản độc lập: phiên bản package, `schemaVersion` của document và `version` của block. Nâng npm package không đồng nghĩa tự đổi schema. Canonical JSON/checksum dùng để so sánh nội dung; checksum không thay thế chữ ký hoặc phân quyền.

Unknown block có thể được bảo toàn ở chế độ permissive. Khi ghi dữ liệu nghiệp vụ, host cần registry đầy đủ và policy cho unknown block; TypeScript revision repository dùng strict validation. Unknown block được giữ không có nghĩa mọi renderer đều hiển thị được.

## 6. Luồng đọc, sửa và lưu

1. Backend xác thực người dùng và kiểm tra quyền đối với document/workspace/channel.
2. Repository trả canonical document cùng revision hiện tại.
3. UI render document hoặc chuyển qua editor adapter.
4. Editor trả canonical document; hook/controller phía client quản lý draft và trạng thái lưu.
5. Request lưu gửi document, revision mong đợi và idempotency key.
6. Backend kiểm tra lại quyền, ID, schema, block props và hạn mức đầu vào.
7. Repository ghi nguyên tử bằng CAS; thành công tạo revision mới, xung đột giữ nguyên draft phía client.
8. Host phát sự kiện sau khi persistence thành công; thông báo realtime không thay thế receipt lưu.

`currentRevision` là revision nội dung. Store CAS version có thể đổi khi publish/archive mà không tạo nội dung mới. Không hoán đổi hai giá trị này.

TypeScript repository có draft/publish/unpublish/archive và truy vấn published revision. Go service hiện có create/read/save draft; trường status trong model không chứng minh đã có API publish.

## 7. Editor theo nền tảng

| Nền tảng | Đọc | Chỉnh sửa |
|---|---|---|
| React Web | `DocumentView`/`DocumentRenderer` | `DocumentEditor` hoặc `DisNoteEditor` |
| Node.js | HTML/SSR, plain text và dữ liệu canonical | Thay đổi bằng builders/transforms/service |
| React Native | `DocumentNativeRenderer`, inject native primitives | `NativeDocumentEditor`, inject WebView tới trang React |
| Flutter Web | `DisNoteDocumentView` | Iframe sandbox qua `DisNoteDocumentEditor` |
| Flutter Android/iOS | `DisNoteDocumentView` | WebView qua cùng widget editor |
| Go | Model, validation, checksum và revision service | API backend; không có UI renderer/editor |

Bridge là giao thức message có version, kiểm tra document ID, loại message và kích thước. Trang editor phải được triển khai riêng trên origin tin cậy. Callback thay đổi chỉ là draft mới; chưa phải bằng chứng đã lưu backend.

## 8. Module nghiệp vụ mở rộng

| Module | Tích hợp tại host |
|---|---|
| Database/workbench | Provider có quyền hiện tại, record CRUD/query/view, record-document access |
| Workspace | Repository cây trang, move/trash/restore/backlink/shared-source |
| Comments/mentions | Provider đọc/ghi thread, tìm mention có phân quyền |
| Assets | Upload/presign, quota, MIME/size, scan và signed URL do backend sở hữu |
| Collaboration | Yjs provider, identity, token, persistence update và generation fence |
| Offline | Queue/cache cục bộ và giải quyết xung đột khi kết nối lại |
| Search/AI | Projection và provider được inject; quyền đọc và credentials ở server |
| Automation | Scheduler/webhook executor và policy server-side; UI không tự thực thi quyền |
| Sheets | Workbook riêng; liên kết với document bằng ID nếu sản phẩm cần |

Các provider tham chiếu/demo không đại diện cho một deployment production. Với realtime, host phải xử lý thu hồi quyền, reconnect, seed duy nhất và replay; không seed độc lập cùng nội dung vào mỗi Y.Doc.

## 9. Chuyển đổi và mức bảo toàn

Canonical JSON là nguồn lưu trữ. Markdown và HTML là định dạng trao đổi có thể mất metadata, ID hoặc custom block; đọc warnings khi chuyển đổi.

DOCX do DisNote tạo chứa nội dung Word và snapshot canonical kèm checksum. Import khôi phục snapshot chỉ khi kiểm tra hợp lệ. Nếu Word content bị sửa hoặc file đến từ bên ngoài, importer chuyển sang semantic parsing và phát diagnostics; không có cam kết giữ nguyên mọi bố cục Word.

XLSX trong sheets có cơ chế snapshot/semantic fallback riêng. Spreadsheet và document không dùng chung model. PDF/Excel/Word fidelity cần kiểm chứng theo file thật; không suy ra từ việc export tạo được byte array.

## 10. SOLID, mở rộng và migration

- Controller xử lý transport; service xử lý nghiệp vụ; repository xử lý database.
- UI component hiển thị; hook/session quản lý draft và side effects; serializer/validator tách riêng.
- Custom block cần schema, props validator, plain-text projection, migration và renderer tương ứng từng nền tảng.
- Mở rộng qua registry/preset, provider hoặc strategy; không patch vendor editor để thay định dạng canonical.
- Migration có tính quyết định, không gọi network, không phụ thuộc user hiện tại và không sửa dữ liệu gốc khi lỗi.
- UI host dùng từ điển vi/en; event names, storage keys, routes và error identifiers đặt trong constants.

## 11. Bảo mật và vận hành

Client-side `editable`, `canManage` hoặc `canEdit` chỉ điều khiển UI. Node host phải bọc repository bằng authorization service; Go service yêu cầu `revision.Policy` và mặc định từ chối khi thiếu policy.

Không lấy actor từ body/header tự khai báo rồi tin cậy. Không đưa access/refresh token vào editor URL. Giới hạn request body, nesting depth, ZIP/XML expansion, asset origins và thời gian xử lý import. Custom HTML renderer phải escape dữ liệu và kiểm tra URL.

Repository aggregate chứa cả lịch sử có thể tăng kích thước theo thời gian. Cần thiết kế retention/compaction và đo tải trước khi dùng cho lịch sử lớn. Live database, thiết bị thật, IME, bàn phím, offline, thu hồi quyền và deployment cần các gate riêng.

## 12. Bản đồ kiểm chứng tài liệu

| ID | Yêu cầu | Nguồn đối chiếu |
|---|---|---|
| DOC-01 | Đúng bốn tài liệu chính | Bốn file Markdown trong `docs/` |
| DOC-02 | Kiến trúc và contract đúng nguồn | `core/model`, registry, storage, `package.json` exports |
| DOC-03 | React/React Native/Node.js | `react/index.tsx`, `renderer-native`, `mobile`, `persistence` |
| DOC-04 | Go/Gin/Fx | `../DisNote-Go-SDK/{revision,transport/gin,fxmodule,storage}` |
| DOC-05 | Flutter Web/mobile và Nest client | `sdks/flutter/lib`, pubspec và publish workflow |
| DOC-06 | Liên kết và ví dụ hợp lệ | Kiểm tra file đích và đối chiếu chữ ký API; build/test được báo riêng theo lần chạy |
| DOC-07 | Dev hiểu dữ liệu và vòng đời lưu trữ | Mục 13–16: state sinh từ repository, wrapper Mongo, DDL SQL, revision/publish/restore, assets và offline |
| DOC-08 | Custom có ví dụ liên runtime | `consumer.notice`: schema/validator, preset, reader React/HTML/native/Flutter, host validation Go và migration |
| DOC-09 | Có bài thực hành đi từ đầu đến kết quả | Lifecycle Node chạy được, chương trình Go hoàn chỉnh và reader Flutter độc lập; phạm vi kiểm chứng mỗi runtime được báo riêng |

Đây là bản đồ nguồn cho tài liệu, không phải nghiệm thu UI/API/database/realtime của sản phẩm. Việc sửa tài liệu không bổ sung endpoint, policy hoặc khả năng runtime mới.

## 13. Dữ liệu thực sự được lưu như thế nào?

### 13.1. Phân biệt năm loại dữ liệu

| Loại | Ví dụ | Nơi lưu phù hợp | Có nằm trong canonical document không? |
|---|---|---|---|
| Nội dung | Heading, paragraph, custom block | Snapshot `revisions[n].document` | Có |
| Quản lý xuất bản | Slug, status, current/published revision | `stored` trong state | Không; đây là metadata quản lý repository |
| Lịch sử | Snapshot, checksum, actor và thời gian mỗi lần lưu | `revisions` trong adapter aggregate hiện có | Không nằm trong một document đơn lẻ |
| Tài nguyên nhị phân | PNG, video, file đính kèm | Object storage; database giữ asset record | Chỉ giữ `assetId`/props tham chiếu |
| Trạng thái giao diện | Selection, menu mở, panel, spinner | State của component/hook/session | Không |

User/workspace/channel membership, ACL, comments và Yjs updates là các aggregate/contract riêng. Việc document chứa `reference` hoặc `databaseId` không nhúng toàn bộ dữ liệu của đối tượng đó vào document và không cấp quyền đọc đối tượng đó.

Không cần tạo một collection/table cho mỗi paragraph khi dùng adapter aggregate hiện tại. Toàn bộ cây blocks nằm trong JSON snapshot. Nếu cần tìm kiếm theo block hay analytics, xây projection/index riêng có thể tái tạo từ canonical data; đừng biến projection thành nguồn nội dung thứ hai.

### 13.2. Một state hoàn chỉnh sau khi create

Ví dụ sau được sinh từ `RevisionDocumentRepository` với clock cố định. Đây là **state nội bộ của TypeScript reference repository**, không phải response bắt buộc cho mọi HTTP API của sản phẩm:

```json
{
  "id": "doc_intro",
  "revision": 1,
  "stored": {
    "id": "doc_intro",
    "slug": "gioi-thieu",
    "locale": "vi",
    "kind": "ARTICLE",
    "title": "Giới thiệu",
    "status": "draft",
    "currentRevision": 1,
    "schemaVersion": 1,
    "createdBy": "user_01",
    "createdAt": "2026-11-20T00:00:00.000Z",
    "updatedAt": "2026-11-20T00:00:00.000Z"
  },
  "revisions": [{
    "documentId": "doc_intro",
    "revision": 1,
    "document": {
      "format": "disnote-document",
      "schemaVersion": 1,
      "id": "doc_intro",
      "blocks": [{
        "id": "block_intro",
        "type": "paragraph",
        "version": 1,
        "props": {},
        "content": [{ "type": "text", "text": "Xin chào" }]
      }],
      "metadata": {
        "createdAt": "2026-11-20T00:00:00.000Z",
        "updatedAt": "2026-11-20T00:00:00.000Z",
        "title": "Giới thiệu",
        "locale": "vi"
      }
    },
    "plainText": "Xin chào",
    "checksum": "4381312be7322d3a53877871d19e67be3e8643624e159e6b628a6854c5578470",
    "createdBy": "user_01",
    "createdAt": "2026-11-20T00:00:00.000Z",
    "source": "editor"
  }],
  "idempotency": {}
}
```

`stored.title` dùng cho danh sách/quản lý; `document.metadata.title` đi cùng nội dung. Khi save draft, repository cập nhật stored title từ document nếu có. `stored.updatedAt` là thời điểm repository ghi; repository không tự sửa mọi field timestamp bên trong document. Host phải định nghĩa rõ quyền sở hữu metadata để không nhầm thời gian do client gửi với audit time server.

`plainText` là projection phục vụ tìm kiếm/preview, không đủ để khôi phục document. `checksum` được tính bởi thư viện; không tự copy checksum cũ sang nội dung mới.

### 13.3. MongoDB lưu một record bọc state

Adapter TypeScript tạo record có các trường sau; MongoDB có thể thêm `_id`:

| Trường ngoài | Giá trị lấy từ đâu | Tại sao có bản sao? |
|---|---|---|
| `id` | `state.id` | Định danh document và unique index |
| `revision` | `state.revision` | Predicate CAS cho update nguyên tử |
| `slug`, `locale` | `state.stored` | Unique index và tìm published content |
| `state` | Toàn bộ state ở ví dụ trên | Snapshot aggregate bền vững |

Ứng dụng chọn collection name, ví dụ `document_states`. Adapter không hardcode tên collection. Index bắt buộc: unique `{id: 1}` và unique `{slug: 1, locale: 1}`. Khi save, filter gồm cả ID và revision ngoài; chỉ một writer có revision đúng được cập nhật.

### 13.4. PostgreSQL lưu state vào JSONB

DDL tương ứng adapter TypeScript mặc định:

```sql
CREATE TABLE IF NOT EXISTS disnote_document_states (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK (revision > 0),
  slug TEXT NOT NULL,
  locale TEXT NOT NULL,
  state JSONB NOT NULL,
  UNIQUE (slug, locale)
);
CREATE INDEX IF NOT EXISTS disnote_document_states_updated_at_idx
  ON disnote_document_states ((state->'stored'->>'updatedAt'));
```

Go adapter dùng `BIGINT` cho revision và không tạo cùng expression index. Schema tương tự không bảo đảm hai runtime có thể đồng thời ghi chung bảng một cách an toàn: phải kiểm chứng field mapping, serialization, validation, policy và CAS trên dữ liệu thực tế trước khi cho hai writer cùng sở hữu aggregate.

Truy vấn sau dùng để **chẩn đoán dữ liệu**, không thay authorization API:

```sql
SELECT id, revision AS store_revision,
       state->'stored'->>'currentRevision' AS content_revision,
       state->'stored'->>'publishedRevision' AS public_revision,
       jsonb_array_length(state->'revisions') AS snapshot_count
FROM disnote_document_states
WHERE id = 'doc_intro';
```

## 14. Ví dụ đầy đủ về vòng đời dữ liệu

Giả sử sau create có content revision 1 và store revision 1:

| Thao tác | Content revision | Store revision | Published revision | Snapshot mới? |
|---|---:|---:|---|---|
| Create bản A | 1 | 1 | Chưa có | A ở revision 1 |
| Save bản B, expected=1 | 2 | 2 | Chưa có | B ở revision 2 |
| Publish revision 2 | 2 | 3 | 2 | Không |
| Save bản C, expected=2 | 3 | 4 | 2 | C ở revision 3 |
| Restore nội dung A bằng save draft, expected=3 | 4 | 5 | 2 | Bản sao A ở revision 4 |
| Publish revision 4 | 4 | 6 | 4 | Không |

Public reader vẫn thấy B sau khi C được lưu nháp. Restore không xóa revision 2/3 và không tự publish. Publish làm store revision tăng nhưng client lưu nội dung tiếp theo vẫn dùng `currentRevision`, không dùng store revision.

### Hai người cùng sửa

Lan và Nam đều mở content revision 2. Lan lưu trước, server trả revision 3. Nam gửi expected=2; server trả conflict và giữ revision 3. UI Nam giữ draft, hiển thị lựa chọn so sánh/merge/tải lại. Nếu host muốn merge, tạo nội dung đã merge dựa trên server revision mới rồi gửi một operation mới. Tự đổi expected=3 mà không review có thể ghi đè thay đổi của Lan.

### Retry vì mất response

Server đã nhận operation `op-42`, tạo revision 3 nhưng client mất mạng trước khi nhận response. Client retry **đúng payload** với `op-42`; receipt giúp trả revision đã nhận. Nếu người dùng sửa tiếp thành payload khác, dùng operation key mới. Reference receipt map cần host bổ sung actor/payload binding và retention như hướng dẫn nền tảng.

## 15. Asset, comment, database và dữ liệu offline

### Asset upload

1. Client yêu cầu backend cấp quyền upload với MIME/size dự kiến.
2. Backend kiểm tra actor, quota và loại file rồi cấp URL upload giới hạn thời gian.
3. Client upload binary vào object storage.
4. Backend xác nhận/scan và tạo hoặc cập nhật asset record.
5. Document lưu block chứa asset ID; khi đọc, resolver lấy URL được cấp quyền hiện tại.

Không lưu nguyên video hoặc base64 ảnh lớn vào mỗi revision. URL ký có thời hạn không nên là ID bền vững. Xóa một block khỏi draft không đồng nghĩa được xóa ngay binary: revision cũ, published document hoặc tài liệu khác có thể còn tham chiếu. Cần garbage collection theo reference/retention policy của sản phẩm.

Comments có author, thread, status và anchor riêng. Database records và workbook cells có repository riêng. Một document block trỏ đến database/workbook không làm các record/cell tự nằm trong lịch sử document. Nếu sản phẩm cần restore đồng thời body và records/comments, phải thiết kế transaction/snapshot tổng hợp riêng; tính năng đó không tự xuất hiện từ `saveDraft`.

### Offline

RAM draft, cache cục bộ và server snapshot là ba trạng thái khác nhau. Có RAM draft không bảo đảm sống qua app kill. Cache không cấp quyền đọc mãi sau khi logout/revoke. Host chọn storage local, khóa mã hóa nếu cần, namespace theo tài khoản, TTL và cách dọn khi logout. Hàng đợi cần lưu document ID, base revision, operation key, payload và trạng thái receipt; không enqueue token bí mật lâu dài cùng payload.

## 16. Tự viết repository và vận hành dữ liệu

Tự thay Mongo/PostgreSQL adapter chỉ khi implementation mới giữ các invariants:

1. Create là insert-if-absent, đồng thời enforce uniqueness ID và slug/locale.
2. Update so sánh CAS và ghi toàn bộ thay đổi nguyên tử; không tách `SELECT` rồi `UPDATE` không có predicate version.
3. Read trả bản sao/giá trị độc lập; sửa object trong service không tự sửa state đã lưu.
4. History giữ snapshot/checksum nhất quán; rollback transaction không để receipt thành công giả.
5. Policy vẫn ở application boundary; đổi database không được làm mất tenant scope.

Khóa uniqueness hiện tại là slug/locale toàn collection/table, **không có tenant ID trong index**. Nếu mỗi workspace cần slug trùng nhau, host phải thêm tenant namespace có kiểm soát hoặc viết repository contract/adapter phù hợp; chỉ thêm field `workspaceId` vào JSON không làm constraint thay đổi.

Khi backup, lưu database snapshots cùng object-storage assets và schema/fixture version cần để đọc chúng. Khi restore sang staging, kiểm tra canonical validation, published revision, history, asset resolution và quyền trước khi chuyển traffic. Tạo HTML/index lại từ canonical data thay vì lấy HTML cache làm bản backup nội dung.

Việc tách aggregate thành các bảng `documents`, `revisions`, `receipts` là phương án mở rộng do host triển khai, chưa phải layout của adapter aggregate hiện tại. Cần transaction hoặc cơ chế commit tương đương để các bảng vẫn nhất quán. Không đổi layout bằng hướng dẫn SQL thủ công rồi tiếp tục dùng adapter cũ.

## 17. Từ điển cho dev mới

| Thuật ngữ | Hiểu trong tài liệu này |
|---|---|
| Canonical document | JSON gốc mà các nền tảng cùng hiểu; từ đây có thể render hoặc chuyển đổi |
| Snapshot | Bản sao toàn bộ nội dung ở một thời điểm, không chỉ phần text vừa thay đổi |
| Content revision | Số phiên bản nội dung tăng sau một lần lưu được chấp nhận |
| CAS, compare-and-swap | Chỉ ghi nếu version database vẫn đúng như lúc mình đọc; tránh hai writer âm thầm ghi đè nhau |
| Idempotency key | Mã nhận diện một thao tác để retry không thực hiện lại thao tác đã nhận |
| Receipt | Dấu xác nhận backend đã nhận một thao tác và tạo revision nào |
| Repository | Interface/cụm code đọc ghi dữ liệu; service không cần biết cụ thể database nào |
| Adapter | Cầu nối từ hợp đồng chung sang database, editor hoặc transport cụ thể |
| Registry | Danh sách định nghĩa block mà validator/core biết cách hiểu |
| Preset | Gói cấu hình registry và capabilities/giới hạn để host áp dụng |
| Renderer | Code biến JSON thành giao diện hoặc HTML; không tự lưu dữ liệu |
| Migration | Chuyển dữ liệu version cũ sang schema mới bằng bước đã định nghĩa |
| Projection | Dữ liệu dẫn xuất như plain text/search index; có thể tạo lại từ nguồn gốc |
| Aggregate | Một nhóm dữ liệu được xem như một đơn vị nhất quán khi ghi |
| Host | Ứng dụng đang tích hợp thư viện: frontend, backend hoặc composition root của bạn |
| Bridge | Kênh message giữa Flutter/native container và trang React editor |
| Publish | Chọn revision được public reader nhìn thấy; khác với lưu bản nháp |

## 18. Document + Sheets completion ledger — 02/12/2026

Yêu cầu nguồn: hoàn thiện các thiếu sót được audit ở document kiểu Notion và sheet kiểu Excel. Đây là thư viện có các thành phần tích hợp; toàn bộ sản phẩm Notion/Excel không phải một acceptance criterion có thể suy ra từ tên tính năng. Trạng thái dưới đây tách rõ hành vi trong thư viện và deployment của host.

| ID | Hành vi | UI / API / policy / persistence / event / test | Trạng thái |
|---|---|---|---|
| COMPLETE-DOC-01 | Giữ editor block, page tree, comments, revision, database views và offline/collaboration hiện có | Các module document giữ nguyên; regression Node và browser production-assets qua `e2e/fixtures.ts` | Partial ở mức toàn bộ Notion; kiểm tra hồi quy ghi ở evidence bên dưới |
| COMPLETE-SHEET-01 | Sheet độc lập có React grid vi/en | `src/react/SpreadsheetEditor`, `SpreadsheetGrid`, `messages`; optional `@disnote/sheets/react` và CSS, root không import React | Proven ở build và các browser cases ghi bên dưới |
| COMPLETE-SHEET-02 | Chọn vùng, bàn phím, clipboard, fill, undo/redo | Grid/hook; `commands`, `clipboard`, `references`; batch atomic, anchors và structural reference rewrite có regression | Proven ở engine; browser range fill/edit/undo có evidence riêng |
| COMPLETE-SHEET-03 | Sheet CRUD, row/column edits, merge/freeze, sizes, notes, sort/filter | React controls; immutable workbook commands; sparse dimension layout; validation trước persistence | Partial: engine/build kiểm chứng; chưa có exhaustive browser case cho mọi control và IME/device |
| COMPLETE-SHEET-04 | Mở rộng công thức | `functions.ts`, matrix ranges, criteria, lookup, text, date, arithmetic, lazy error handling và shared evaluator | Proven cho tested subset; toàn bộ hàm/semantics Excel chưa hoàn thành |
| COMPLETE-SHEET-05 | CSV/XLSX có style, notes, calculated cache và conditional rules | Native OOXML adapters; whole-archive fingerprint; stale canonical snapshot bị từ chối; external-style/no-snapshot và comment-edit tests | Proven ở byte/semantic round-trip; desktop Excel/LibreOffice visual corpus chưa kiểm chứng |
| COMPLETE-SHEET-06 | Save/read có policy và CAS | `WorkbookService` inject policy; `http.ts` authenticates before dispatch, body/path limits, generic server errors; repository CAS/idempotency; policy revocation/HTTP regressions | Proven ở injected service + Request/Response; host production mount/auth còn blocked |
| COMPLETE-SHEET-07 | Lịch sử và restore tạo revision mới | HTTP history/restore, optional transport, React history; manage + write policy; immutable snapshots, bounded state, retry key | Proven ở service/session tests; browser history case ghi riêng nếu chạy |
| COMPLETE-SHEET-08 | Đồng bộ không ghi đè draft | Session merge disjoint cells, explicit conflict choices, subscribe hint + polling; reads qua policy; IndexedDB transaction CAS; BroadcastChannel demo | Proven ở unit và hai-page browser demo; không phải CRDT/presence, network/live DB còn blocked |
| COMPLETE-SHEET-09 | Giữ draft khi offline/lỗi/reload | Injected `WorkbookDraftStore`, account/tenant/tab namespace; browser draft store; unknown-commit retries giữ request/key; clear sau acknowledgement | Proven ở session recovery tests; quota/private-mode/full browser crash chưa kiểm chứng |
| COMPLETE-SHEET-10 | Chart và pivot | `analytics.ts`, `AnalysisPanel`: group/count/sum/average/min/max và bar chart; React controls | Partial: projection cơ bản; không phải native Excel chart/PivotTable object và không xuất những object đó |
| COMPLETE-SHEET-11 | Đóng gói và hướng dẫn tích hợp | Public exports, optional React peer, CSS side effects, browser/http subpaths, demo `/sheets`, TypeScript guide và package README | Build/pack targets được kiểm; chưa publish |
| COMPLETE-PLATFORM-01 | Live DB, authenticated production, native SDK parity và file compatibility đầy đủ | Cần môi trường host/database/toolchain và corpus thực tế; thư viện không tự triển khai host policy | Blocked/partial; không gộp vào Node/browser fixture passes |

Implementation map: workbook domain ở `packages/sheets/src/{model,validation,workbook,commands,references,formula,functions,analytics,clipboard}.ts`; application/session ở `{service,session}.ts`; ports/adapters ở `{persistence,persistence-mongodb,persistence-postgres,browser,http}.ts`; OOXML ở `{import-export,xlsx-styles,xlsx-notes}.ts`; React ở `src/react`; demo ở `examples/react-demo/src/SheetsLab.tsx`; tests ở `packages/sheets/test/completion.test.ts` và `e2e/sheets.spec.ts`.

History giữ tối đa 50 versions và state envelope 12 MiB; repository tự bỏ các bản cũ trước khi vượt budget. Idempotency giữ 256 receipts. Retry cùng key với payload khác bị từ chối. Những giới hạn này là một phần contract, không thay thế lưu trữ lịch sử chuẩn hóa/backup của host.

Browser fixture `e2e/static.config.ts` chạy Chrome với desktop và Pixel viewport, phục vụ Vite production assets bằng Playwright request interception. Đây là browser thật với IndexedDB/BroadcastChannel thật; không phải bằng chứng HTTP server, production auth, MongoDB/PostgreSQL hay WebSocket Internet. Các kết quả phải được cập nhật từ lượt chạy hiện tại.

**Evidence mới, 02/12/2026:** `npm run verify` exit 0, gồm typecheck, lint, 232 Node tests (223 pass, 9 configured skips, 0 fail), library build, Nest/collaboration example typechecks, Vite, Next.js và Storybook builds. 8 skips cần MongoDB và 1 skip cần loopback WebSocket. `npm run test:e2e:static -- --reporter=list`: 44 browser cases, 43 pass, 1 desktop skip của assertion chỉ áp dụng mobile, 0 fail; fixture kiểm tra không có uncaught page errors. Bao gồm 14 ca sheet qua desktop/mobile: edit/recalculate/save/reload, range fill/undo, two-page revision sync, vi/en/viewport containment, chart/conditional/history restore, native clipboard và giữ local draft khi remote sửa cùng ô. Document regression bao gồm editor/IME/clipboard/math, CRUD/six database views, comments, offline/queue, Yjs convergence, synced sources, page tree/trash/restore, history và mobile bridge. Ngày calendar trong test được lấy theo tháng hiện tại để tránh fixture cũ theo tháng 10.

`npm run release:pack-check` exit 0 cho core/react/sheets; sheet tarball inventory có 128 files, bao gồm CSS và JS/declarations cho các public exports. Strict TypeScript check riêng cho SheetsLab và browser fixtures/specs exit 0. `git diff --check` và lint bổ sung e2e exit 0. Screenshot desktop/Pixel sheet đã được xem. Các file log tạm trong workspace `tmp/document-library-completion-*` là bằng chứng chạy; các giới hạn production/live DB/native/file-corpus phía trên vẫn mở. Không commit, push, publish hay deploy trong lượt này.
## 19. Expanded Sheets and main demo - 02/12/2026

This checkpoint supersedes section 18's chart/pivot export limitation. Native
objects are now exported; external editing/import compatibility remains bounded.
Source requirement: complete the standalone Sheet module and update the main demo.

| ID | Accepted behavior | Implementation and applicable boundaries | Evidence / status |
|---|---|---|---|
| SHEET-DEMO-01 | Main demo exposes Sheets and a usable sample | DemoRoot navigation `#sheets`, SheetsWorkspace, localized sample Sales/Budget/Formulas; root engine remains independent of document/React | Proven: main demo desktop/mobile browser route, live calculation, edit/save/reload |
| SHEET-DEMO-02 | Rich worksheet editing | WorkbookTools, grid/CellEditor, formatting, clone/reorder/hide, rows/columns, search/replace, print; commands preserve immutability and references | Engine regressions and build pass; focused browser proofs for edit/search/validation/protection; exhaustive device/accessibility matrix partial |
| SHEET-DEMO-03 | Named ranges and additional formulas | Model/validation, formula/functions, workbench; names survive structure changes and XLSX; criteria/statistical/financial subset | Proven unit cases include SUMIFS/COUNTIFS/MAXIFS/LOG10 and named formulas; not every Excel function |
| SHEET-DEMO-04 | Typed validation and protected ranges | UI selects/date editors; rules enforced by commands, persistence and WorkbookService. Changing validation/protection requires manage policy; a client cannot remove a rule and bypass the policy | Proven service bypass regressions and browser validation/protection/read-only cases |
| SHEET-DEMO-05 | Clipboard retains metadata and moves references | Structured clipboard MIME, relative copy, delayed cut, atomic relocate, stale source rejection; grid batches commands | Proven engine regressions; OS clipboard/device coverage remains partial |
| SHEET-DEMO-06 | Saved charts and two-axis pivot | AnalysisPanel persists range/group/aggregate/title/type; bar/line/pie; live data projections | Proven sample/pivot unit and browser configuration/reload |
| SHEET-DEMO-07 | Actual native XLSX chart/pivot export | xlsx-analyses creates chart drawings/relations, pivotTable/cacheDefinition/cacheRecords and helper projections; xlsx-features handles names/validation/protection; styles support fonts/borders | Proven byte/snapshot/semantic tests and independent openpyxl reads: 3 chart types, 1 pivot, 6 cache records, 2 names, cached revenue 9305. No desktop Excel/LibreOffice visual proof |
| SHEET-DEMO-08 | Explicit persistence mode in main demo | API preferred; Mongo router uses isolated collection/revision service/local demo identity; unavailable server uses IndexedDB CAS/drafts and BroadcastChannel hints, visibly labeled; 401/403 never fall back to demo owner | Browser local storage and read/create denial cases pass. Mongo ping unavailable; live API/Mongo persistence is blocked, not inferred from browser tests |
| SHEET-DEMO-09 | Packaging, bilingual docs and visible preview | Optional samples export, CSS feature file, bundled tarball installed in main demo, README/TypeScript guide | Library/main builds, lint, tests and pack succeed. Vite reports ready at 127.0.0.1:4173; integrated preview timed out and native browser control was policy-blocked, so user-visible live-page verification is blocked |

Implementation map: engine `packages/sheets/src/{model,validation,rules,workbench,commands,clipboard,formula,functions}.ts`; presentation/printing in `{presentation,printing}.ts`; native files in `{import-export,xlsx-analyses,xlsx-features,xlsx-styles,xlsx-notes}.ts`; UI in `src/react`, styles in `styles.css` and `features.css`; localized fixture in `samples.ts`. Main demo: `../DisNote-Document-Demo/src/features/sheets/`, `src/app/DemoRoot.tsx`, `src/shared/i18n`, `server/sheets/`, `e2e/sheets*`.

Fresh evidence: library `npm run build` and `npm run lint` exit 0; `npm test`
240 total, 231 pass, 9 explicit environment skips, 0 fail. Library production-asset
browser suite: 43 pass, 1 viewport-only skip, 0 fail; Storybook build passes.
Main demo `npm run build` exits 0; `npm run test:e2e:sheets -- --reporter=list`
16/16 desktop/mobile cases pass with no uncaught page errors. These browser tests
serve production assets through request interception with real IndexedDB; they
do not prove live HTTP/Mongo. Main demo unit suite: one pass, one Mongo skip.
Independent reader: `python scripts/verify-sheet-xlsx.py ../tmp/disnote-native-types.xlsx 3`.
An openpyxl-resaved external file also semantically imports names/validation and
recalculates total 9305. Logs are in workspace `tmp/sheet-final-*`,
`tmp/sheet-expansion-browser.log`, `tmp/sheet-expansion-storybook.log`.

The aggregate `npm run verify` is **blocked** at the unchanged Next example's
Windows EPERM mkdir for `.next/server/app/_not-found.segments/_not-found`;
an isolated retry after archiving generated output fails the same way. This is
not recorded as a passing gate. Main Vite demo and library build/test are separate.
MongoDB was unreachable; production sessions/tenant policy, native SDK parity,
VBA/macros, all Excel semantics, external chart/pivot model import, arbitrary
file fidelity and desktop application visual compatibility remain open.
No commit, push, registry publish or deployment performed.

## 20. Multi-provider AI, OCR and conversion ledger - 03/12/2026

Source requirement: complete the Notion-style document and standalone Sheet
integration with multi-provider AI APIs, OCR and DisNote Markdown/DOCX conversion.
“Complete Notion/Excel” remains a product direction, not a truthful claim of every
behavior in those external products. This ledger records the implemented vertical
slice and keeps live-provider/file-fidelity boundaries explicit.

| ID | Accepted behavior | Implementation and boundaries | Status |
|---|---|---|---|
| AI-OCR-01 | Server-side multi-provider completion client | `search-ai/client.ts`; OpenAI-compatible/9Router, Anthropic and Gemini request/response strategies; HTTPS/localhost endpoint validation, bounded prompt/media/response, abort and generic errors; custom providers implement `AICompletionClient` | Proven by mocked protocol tests; live provider credentials/network not exercised |
| AI-OCR-02 | AI edits a document through preview/confirm | `createOperationDocumentAIProvider` produces bounded JSON operations; `DocumentAIService` checks edit/read policies, validates blocks and canonical checksum before confirm | Proven by operation/provider/service regressions; AI cannot persist directly |
| AI-OCR-03 | AI edits a workbook through preview/confirm | `sheets/ai.ts`; provider emits only `WorkbookCommand`; engine applies atomic validation/protection/reference updates; policy runs before provider; revision fence rejects stale confirm | Proven by focused Sheet AI tests; host must persist through `WorkbookService` CAS |
| AI-OCR-04 | DisNote Markdown ↔ DOCX without AI | Existing canonical/semantic DOCX pipeline is composed by `DocumentConversionService`; embedded snapshot and diagnostics remain visible | Proven by deterministic round-trip test; arbitrary Word layout/macros remain unsupported |
| AI-OCR-05 | OCR image/PDF input to Markdown/DOCX | `OCRProvider` port supports image/PDF, language hints, confidence/pages/provenance/warnings; built-in vision adapter supports JPEG/PNG/WebP/GIF; PDF uses injected dedicated OCR provider | Proven with mocked vision and custom PDF OCR; no real OCR engine/runtime corpus exercised |
| AI-OCR-06 | Optional AI normalization after deterministic/OCR extraction | `MarkdownAITransformer` and conversion stages preserve provenance; prompt treats source as untrusted and requests no invented facts | Proven by pipeline tests; semantic accuracy requires human review |
| AI-OCR-07 | Package integration | Public subpaths `@disnote/core/import-export/conversion` and `@disnote/sheets/ai`; TypeScript guide shows server-only composition and CAS persistence | Build/lint/tests pass; publication not performed |
| AI-OCR-08 | Production acceptance | Real provider keys/model IDs, rate limits, billing, OCR corpus, scanned multilingual/handwriting/table accuracy, malware handling, authenticated host API, observability and retention | Blocked/not run; must not be inferred from mocks |

Fresh evidence on 03/12/2026: `npm run lint`, root `npm run build` and
`npm run verify:integration` exit 0; focused AI/OCR/conversion tests pass 13/13.
Full `npm test` reports 263
tests: 254 pass, 9 configured environment skips, 0 fail. The skips are eight
MongoDB cases without `DISNOTE_TEST_MONGO_URI` and one loopback WebSocket case.
All three package dry-runs pass using the workspace-local npm cache; the first
attempt was blocked by an operating-system EPERM in the external `D:\npm-cache`
and is not counted as a package failure. No external AI/OCR request, registry
publication, commit, push or deployment was performed in this checkpoint.

## 21. Node.js and Flutter Web runtime ledger - 03/12/2026

Source requirement: run the libraries with Node.js and Flutter, give Flutter a
real Web demonstration comparable to the Node/React examples, and inspect code
and logs without controlling the user's desktop UI.

| ID | Accepted behavior | Implementation and boundaries | Fresh evidence / status |
|---|---|---|---|
| NODE-FLUTTER-01 | Node.js packages remain healthy | Root workspaces keep the framework-neutral core, React adapter and standalone Sheets package; generated Flutter outputs are excluded from ESLint | Fresh `npm run verify` exits 0: typecheck/lint/build/integration, 267 tests (258 pass, 9 configured skips), React/Next examples and Storybook |
| NODE-FLUTTER-02 | Flutter exposes the shared document and workbook contracts | Existing document model/client/session plus `sheet.dart` workbook validation/CAS client; `sheet_view.dart` adds a bounded responsive grid and localized formula/boolean labels | Dart format and Flutter analyzer pass on Flutter 3.50.1 / Dart 3.14.0 |
| NODE-FLUTTER-03 | A real Flutter Web example covers Document and Spreadsheet | `sdks/flutter/example` has vi/en destinations, canonical document data, workbook/formulas, responsive navigation and local web manifest/bootstrap | Release Web compilation passes; artifact includes both application destinations |
| NODE-FLUTTER-04 | Web startup does not require a third-party runtime CDN | Root `build:flutter:web` uses `--no-web-resources-cdn`; CanvasKit and runtime assets are local | Initial headless run exposed gstatic DNS dependency; rebuilt local-resource artifact starts successfully |
| NODE-FLUTTER-05 | Production assets execute in a browser without controlling the desktop | `scripts/verify-flutter-web-runtime.mjs` serves build assets through Playwright interception, launches headless Chromium, checks application mount, switches Document to Spreadsheet and rejects console/page/request errors | Pass at 1280x800: document view true, sheet view true, zero errors |
| NODE-FLUTTER-06 | Native test/publication limits stay explicit | Flutter test runner needs an internal loopback WebSocket; pub dry-run performs a live pub.dev name lookup after archive creation | Analyzer passes. VM/widget tests are blocked by sandbox socket error 10057. Dry-run creates a 34 KB archive then is blocked by pub.dev DNS; neither is recorded as pass |

Implementation map: Flutter contract/client `sdks/flutter/lib/src/{model,sheet,api_client,http_transport}.dart`; presentation `document_renderer.dart` and `sheet_view.dart`; Web example `sdks/flutter/example/{lib,web}`; browser verification `scripts/verify-flutter-web-runtime.mjs`; root commands `build:flutter:web` and `verify:flutter:web:runtime`.

## 22. Secure AI host, Flutter client and tutorial ledger - 04/12/2026

Source requirement: complete the library further, expose a safe AI integration
for Node.js and Flutter, document it on the Document Library landing page, and
prepare reproducible push/publication commands.

| ID | Accepted behavior | Implementation and boundaries | Fresh evidence / status |
|---|---|---|---|
| AI-HOST-01 | A trusted Node host exposes document AI preview/confirm | `search-ai/http.ts` authenticates before provider access, bounds JSON, verifies route/document identity and maps stale previews to conflict; `DocumentAIService` validates target/context before generation | Typecheck/lint and success, unauthenticated, mismatched-ID and stale tests pass |
| AI-HOST-02 | A trusted Node host exposes workbook AI preview/confirm | `sheets/ai-http.ts` wraps `SpreadsheetAIService` with authentication, bounded JSON, identity/revision fences and generic provider failures | Focused authorization, preview, confirm and stale test passes |
| AI-HOST-03 | Flutter uses AI without provider secrets | `sdks/flutter/lib/src/ai.dart` sends session headers only to host endpoints, parses/validates typed document/workbook previews and surfaces server conflicts; accepted data is saved separately through existing CAS clients | Dart format/analyzer and Flutter Web release compilation pass; VM test load is blocked by sandbox loopback socket 10057 |
| AI-HOST-04 | Composition and tutorial are actionable | `examples/content-host` optionally mounts both AI handlers; TypeScript/Flutter guides include 9Router server env, preview/review/confirm/save, security and OCR boundaries | Integration typecheck passes; landing snapshot contains the updated four guides and a bilingual AI tutorial card |
| AI-HOST-05 | Release artifacts include the new public contracts | Changeset requests minor core/sheets releases; Flutter manifest/changelog advance to 0.2.0 and publishing runbook documents manual/OIDC paths | Changeset status resolves core/sheets minor and React patch; all three npm pack dry-runs pass using repository-local cache |
| AI-HOST-06 | Production publication remains an explicit boundary | Live provider/model, real auth/persistence, npm/pub.dev ownership, registry credentials, tags, GitHub push and Cloudflare deploy are external release operations | Not run. Preflight correctly reports dirty tree, unavailable network and missing npm authentication |

Fresh quality evidence on 04/12/2026: root `npm run verify` exits 0;
271 Node tests report 262 pass, 9 configured environment skips and 0 failures;
typecheck, lint, package/example/Next/Storybook builds pass. Flutter analyzer and
no-CDN Web release build pass, and headless production assets show Document and
Spreadsheet with zero console/page/request errors. Landing typecheck and 6/6 tests
pass; production build emits 173 pages from the four canonical guides. No commit,
push, registry publication or deployment was performed.
