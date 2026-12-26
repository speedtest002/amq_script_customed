## [Enter DropD](https://github.com/speedtest002/amq_script_customed/blob/main/amqEnterDropD.user.js)
Source: https://github.com/Einlar/AMQScripts

Những thay đổi so với bản gốc:
- Tương thích client mới: dùng `autoCompleteController` dùng chung và tự tìm đúng instance dropdown của từng ô nhập (quiz hoặc AMQdle)
- Hỗ trợ cả ô trả lời quiz và ô đoán AMQdle (`#apAnswerInputField`): Enter/Tab/bấm suggestion gửi đáp án với cùng thứ tự ưu tiên shortcut → valid title → suggestion; riêng AMQdle, khi ô đã khóa/đã gửi thì Tab được thả tự do
- Nút màu xanh và popover lịch sử đáp án chỉ áp dụng cho quiz
- Tắt tính năng tự submit vào lúc guess phase over
- Giữ dropdown của quiz không bị đóng sau khi chọn đáp án (đã gộp từ Keep Dropdown Open, không cần cài riêng nữa)
- Thêm một nút màu xanh để nhận biết tính năng này đang bật hay không (có thể dùng để toggle); hover để xem các đáp án đã gửi trong bài, mỗi dòng kèm thời gian đáp án do server trả về (ms)
- Phím [Tab] luôn giữ focus trong ô trả lời (không nhảy sang nút/control khác, kể cả khi script tắt hoặc giữ Shift); khi script bật, Tab vẫn chọn/gửi đáp án
- Nút màu kiểm tra đáp án server xác nhận gần nhất (mọi nguồn submit, kể cả Shift+Enter): xanh = valid, vàng = không valid, xám = script tắt
- Dropdown hiện kết quả ngay khi gõ: tìm một lượt trên danh sách đã sắp xếp sẵn thay vì chờ timer từng đợt 1000 tên như client gốc, và tắt hiệu ứng mở/đóng (luôn bật, không phụ thuộc nút toggle)
- Cách khớp suggestion giống hệt dropdown gốc, kể cả xử lý dấu nháy đơn: gõ `girls last` vẫn khớp `Girls' Last Tour`
- Dấu cách khớp thêm `♡` (client gốc chỉ có `♥`, `★`, `☆`...): gõ `love live` khớp cả `Love♡Live`
- Bảng shortcut key → đáp án khai báo trong script (`ANSWER_SHORTCUTS`, khớp chính xác raw, phân biệt hoa thường/khoảng trắng) được kiểm tra trước valid title và suggestion; trúng thì gửi đáp án ngay, không trúng thì tra như cũ
- Giữ nguyên ngữ nghĩa khoảng trắng của dropdown gốc: gõ ` r2` chỉ khớp title có khoảng trắng/ký tự đặc biệt ngay trước `R2` (ví dụ `Code Geass: Hangyaku no Lelouch R2`), không lấy `number24`; gõ `Paripi Koumei` + 1 dấu cách ở cuối sẽ gợi ý title dài hơn như `Paripi Koumei: Road to Summer Sonia`

## [Keep Dropdown Open](https://github.com/speedtest002/amq_script_customed/blob/main/amqKeepDropDOpen.user.js)
Đã gộp vào [Enter DropD](https://github.com/speedtest002/amq_script_customed/blob/main/amqEnterDropD.user.js) từ bản 1.21. Chỉ cần cài script này nếu không dùng Enter DropD; lỡ cài cả hai thì cũng không xung đột


## [AMQ Import/Export custom quiz](https://github.com/speedtest002/amq_script_customed/blob/main/amqImportQuiz.user.js)
- Export quiz đang mở trong Quiz Builder ra file JSON.
- Import file JSON vào Quiz Builder để xem/sửa trước; bấm Save để lưu (không tự lưu ngầm).
- Import Blissfulyoshi: đọc file ranking, khớp `songName` + `artist` với library, rồi nạp thành quiz một rule block (85 bài dùng 15 giây, còn lại 20 giây).
- Tương thích client mới: nạp qua `builder.loadQuiz` thay vì gửi `save quiz` trực tiếp, tránh lỗi `setSaving` khi save modal chưa từng mở và tránh việc builder trống ghi đè quiz vừa import.


## [Answer Stats](https://github.com/speedtest002/amq_script_customed/blob/main/amqAnswerStats.user.js)
Script được custom dựa trên [kempanator/amq-scripts](https://github.com/kempanator/amq-scripts/blob/main/amqAnswerStats.user.js)

Những thay đổi so với bản gốc:
- Tự động khớp với khung video
- Làm mờ khung
- Tô màu của Distribution trong Novice ranked

## [Hide Chat](https://github.com/speedtest002/amq_script_customed/blob/main/amqHideChat.user.js)
Tạo một nút gạt để chuyển chat all thành [hidden] hoặc ẩn hoàn toàn (thay đổi `hideMode` trong script)