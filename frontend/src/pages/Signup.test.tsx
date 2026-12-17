import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { deferred, fail, mockApi } from "../test/api";
import { renderApp } from "../test/render";

const first = () => screen.getByLabelText(/^Ім'я/);
const contact = () => screen.getByLabelText("Контакт у Telegram або Viber");
const phone = () => screen.getByLabelText("Телефон");
const submit = () => screen.getByRole("button", { name: "Надіслати заявку" });

describe("Signup", () => {
  it("sends the form to the API and thanks the visitor", async () => {
    const api = mockApi({ "POST /signup": { message: "ok" } });
    const user = userEvent.setup();
    await renderApp("/signup");

    await user.type(first(), "Іра");
    await user.type(screen.getByLabelText("Прізвище"), "Нова");
    await user.type(contact(), "@ira");
    await user.click(submit());

    expect(await screen.findByRole("heading", { level: 1, name: "Заявку надіслано" })).toBeInTheDocument();
    const [, init] = api.fetch.mock.calls[0];
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ firstName: "Іра", lastName: "Нова", telegramOrViberContact: "@ira", phone: "" });
  });

  it("accepts a phone number instead of a Telegram contact", async () => {
    const api = mockApi({ "POST /signup": {} });
    const user = userEvent.setup();
    await renderApp("/signup");

    await user.type(first(), "Іра");
    await user.type(phone(), "+380 67 123 45 67");
    await user.click(submit());

    expect(await screen.findByText("Заявку надіслано")).toBeInTheDocument();
    expect(JSON.parse(api.fetch.mock.calls[0][1].body)).toMatchObject({ phone: "+380 67 123 45 67", telegramOrViberContact: "" });
  });

  describe("required fields", () => {
    it("needs a first name", async () => {
      const api = mockApi({ "POST /signup": {} });
      const user = userEvent.setup();
      await renderApp("/signup");
      expect(first()).toBeRequired();

      await user.type(contact(), "@ira");
      await user.click(submit());

      expect(api.requests()).toEqual([]);
    });

    it("needs one way to reach the person — each field is required only while the other is empty", async () => {
      const user = userEvent.setup();
      mockApi({ "POST /signup": {} });
      await renderApp("/signup");

      expect(contact()).toBeRequired();
      expect(phone()).toBeRequired();

      await user.type(contact(), "@ira");
      expect(contact()).toBeRequired();
      expect(phone()).not.toBeRequired();

      await user.clear(contact());
      await user.type(phone(), "0671234567");
      expect(contact()).not.toBeRequired();
      expect(phone()).toBeRequired();
    });

    it("sends nothing when neither contact is given", async () => {
      const api = mockApi({ "POST /signup": {} });
      const user = userEvent.setup();
      await renderApp("/signup");

      await user.type(first(), "Іра");
      await user.click(submit());

      expect(api.requests()).toEqual([]);
      expect(screen.queryByText("Заявку надіслано")).not.toBeInTheDocument();
    });
  });

  it("disables the button while sending, so a double click cannot send twice", async () => {
    const hold = deferred<unknown>();
    const api = mockApi({ "POST /signup": () => hold.promise });
    const user = userEvent.setup();
    await renderApp("/signup");
    await user.type(first(), "Іра");
    await user.type(contact(), "@ira");

    await user.click(submit());
    expect(submit()).toBeDisabled();
    await user.click(submit());
    expect(api.requests()).toEqual(["POST /signup"]);

    hold.resolve({});
    await screen.findByText("Заявку надіслано");
  });

  it("shows the server's reason and keeps what was typed when the API refuses", async () => {
    mockApi({ "POST /signup": () => fail(400, "Invalid phone number") });
    const user = userEvent.setup();
    await renderApp("/signup");
    await user.type(first(), "Іра");
    await user.type(phone(), "0671234567");

    await user.click(submit());

    expect(await screen.findByText("Invalid phone number")).toBeInTheDocument();
    expect(first()).toHaveValue("Іра");
    expect(phone()).toHaveValue("0671234567");
    await waitFor(() => expect(submit()).toBeEnabled());
  });

  it("points a visitor who would rather not fill in a form to Telegram", async () => {
    mockApi({});
    await renderApp("/signup");
    expect(screen.getByRole("link", { name: "Просто напишіть нам у Telegram" })).toHaveAttribute("href", "https://t.me/Guchara");
  });
});
